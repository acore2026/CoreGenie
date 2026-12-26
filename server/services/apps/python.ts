import { createHash, randomUUID } from "node:crypto";
import {
  runnerFailure,
  sandboxFailure,
  testDetail,
  type Progress,
} from "./diagnostics.ts";
import path from "node:path";
import fs from "node:fs/promises";
import { validateHeaderValue } from "node:http";
import type { Request, Response } from "express";
import { z } from "zod";
import AdmZip from "adm-zip";
import { openModelSocket } from "./llm.ts";
import { sandbox } from "../sandbox/index.ts";
import { workspaceFilesystemRoot } from "../../utils/workspaceAgentInstructions.ts";
import { AppError, root } from "./storage.ts";
import type { Spec } from "./contract.ts";

export type Backend = {
  spec: Exclude<Spec, { runtime: "static" }>;
  digest: string;
};
export function sourceDir(build: string) {
  return path.join(
    path.dirname(workspaceFilesystemRoot(1)!),
    ".hosted-apps",
    build
  );
}
export const meta = (build: string) => root("manifests", build + ".json");
async function readBackend(build: string): Promise<Backend | null> {
  try {
    return JSON.parse(await fs.readFile(meta(build), "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}
const output = z.object({
  status: z.number().int().min(200).max(599),
  type: z.string().max(300).nullable(),
  disposition: z.string().max(1024).nullable(),
  body: z.string().base64(),
});
async function invoke(
  build: string,
  backend: Backend,
  method: string,
  url: string,
  body: Buffer,
  type: string,
  test: boolean
) {
  if (body.length > 12 * 1024 * 1024)
    throw new AppError("单次请求不能超过 12 MB。", 413);
  const llm = backend.spec.llm
    ? await openModelSocket(build, path.join(sourceDir(build), backend.digest))
    : undefined;
  const result = await sandbox
    .run({
      language: "hosted-app",
      toolId: build,
      build: backend.digest,
      workspaceId: 1,
      timeoutSeconds: 60,
      code: JSON.stringify({
        spec: backend.spec,
        llm: llm?.settings,
        test,
        path: url,
        method,
        type,
        body: body.toString("base64"),
      }),
    })
    .finally(() => llm?.close())
    .catch((error) => {
      throw sandboxFailure(error);
    });
  const startup = runnerFailure(result.exitCode, result.stderr);
  if (startup) throw startup;
  if (result.timedOut || result.truncated)
    throw new AppError(
      result.timedOut
        ? "应用运行超过 60 秒。"
        : "应用输出过大，请控制文件和日志大小。",
      422
    );
  if (result.exitCode !== 0) {
    const detail = testDetail(result.stderr);
    throw new AppError(
      test
        ? "沙箱测试失败。" + (detail || "请检查依赖和入口。")
        : "应用运行失败，请联系应用作者。",
      422
    );
  }
  try {
    const value = output.parse(JSON.parse(result.stdout || ""));
    return {
      ...value,
      detail: test && value.status >= 300 ? testDetail(result.stderr) : "",
      body: Buffer.from(value.body, "base64"),
    };
  } catch {
    throw new AppError("应用返回格式异常，请检查后端输出。", 422);
  }
}

// Exercise the same broker, mount, image and offline Python entrypoint as a real
// app. This synthetic job receives neither the uploaded code nor model settings.
async function probePython() {
  if (!sandbox.isToolAvailable())
    throw new AppError(
      "未找到 Python 沙箱连接或凭据，请管理员检查沙箱服务挂载。",
      503
    );
  const build = randomUUID();
  const source =
    "import sys, flask, fastapi, uvicorn, pptx, openai, multipart, dotenv\ndef run(data): return sys.version.split()[0]\n";
  const digest = createHash("sha256").update(source).digest("hex");
  const dir = path.join(sourceDir(build), digest);
  try {
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, "probe.py"), source);
    const response = await invoke(
      build,
      {
        digest,
        spec: {
          schemaVersion: 1,
          runtime: "python-job",
          publicDir: "static",
          entry: "probe:run",
          tests: [{ method: "POST", path: "/api/run" }],
        },
      },
      "POST",
      "/api/run",
      Buffer.from("{}"),
      "application/json",
      true
    );
    const version = z
      .string()
      .regex(/^3\.\d+\.\d+$/)
      .parse(JSON.parse(response.body.toString()));
    if (response.status !== 200 || !version.startsWith("3.12."))
      throw new AppError(
        "沙箱未返回预期的 Python 3.12 环境，请管理员更新通用沙箱镜像。",
        503
      );
    return (
      "Python " + version + " · Flask、FastAPI、PPTX 和 OpenAI SDK 检查通过。"
    );
  } catch (error) {
    if (error instanceof AppError && error.status === 503) throw error;
    throw new AppError(
      "Python 环境自检失败，请管理员检查运行镜像和工作区挂载。" +
        (error instanceof AppError ? error.message : ""),
      503
    );
  } finally {
    await fs.rm(sourceDir(build), { force: true, recursive: true });
  }
}
let check: Promise<string> | undefined;
let validUntil = 0;
export function checkPython() {
  if (!check || Date.now() >= validUntil) {
    validUntil = Infinity;
    check = probePython().then(
      (message) => {
        validUntil = Date.now() + 60000;
        return message;
      },
      (error) => {
        validUntil = 0;
        throw error;
      }
    );
  }
  return check;
}

export async function testBackend(
  build: string,
  backend: Backend,
  progress?: Progress
) {
  for (const c of backend.spec.tests) {
    const label = c.method + " " + c.path.split("?")[0];
    progress?.("test", label);
    const result = await invoke(
      build,
      backend,
      c.method,
      c.path,
      Buffer.from(JSON.stringify(c.json ?? {})),
      "application/json",
      true
    ).catch((error) => {
      if (error instanceof AppError) {
        if (error.status === 503)
          progress?.("sandbox", "检查沙箱服务和平台配置。");
        throw new AppError(label + " · " + error.message, error.status);
      }
      throw error;
    });
    if (result.status >= 300)
      throw new AppError(
        `接口 ${label} 测试返回 ${result.status}，请检查路径、请求参数和后端逻辑。` +
          (result.detail ? "\n" + result.detail : ""),
        422
      );
    if (c.pptx) {
      try {
        const deck = new AdmZip(result.body);
        if (
          !deck.getEntry("ppt/presentation.xml") ||
          !deck.getEntry("ppt/slides/slide1.xml")
        )
          throw Error();
      } catch {
        throw new AppError(
          label + " 没有返回含幻灯片的 PPTX，请直接返回生成的文件。",
          422
        );
      }
    }
    progress?.(
      "test",
      label + " · HTTP " + result.status + (c.pptx ? " · PPTX 已验证" : ""),
      "ok"
    );
  }
  await fs.mkdir(root("manifests"), { recursive: true });
  await fs.writeFile(meta(build), JSON.stringify(backend));
}
export async function serveBackend(build: string, req: Request, res: Response) {
  const backend = await readBackend(build);
  if (!backend) return false;
  const url = req.url;
  if (!/^\/(?!\/)[!-~]*$/.test(url) || !["GET", "POST"].includes(req.method))
    throw new AppError("请求路径或方法不支持。", 400);
  if (
    backend.spec.runtime === "python-job" &&
    (req.path !== "/api/run" || req.method !== "POST")
  )
    return false;
  const result = await invoke(
    build,
    backend,
    req.method,
    url,
    Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0),
    req.get("Content-Type") || "application/octet-stream",
    false
  );
  const headers = {
    "Content-Type": result.type || "application/octet-stream",
    ...(result.disposition && { "Content-Disposition": result.disposition }),
  };
  for (const [key, value] of Object.entries(headers))
    validateHeaderValue(key, value);
  res
    .set(headers)
    .set("X-Content-Type-Options", "nosniff")
    .status(result.status)
    .end(result.body);
  return true;
}
