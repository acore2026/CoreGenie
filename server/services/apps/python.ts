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
    .catch(() => {
      throw new AppError(
        "无法启动 Python 沙箱，请检查应用运行镜像和沙箱服务。",
        503
      );
    });
  if (result.timedOut || result.truncated)
    throw new AppError(
      result.timedOut
        ? "应用运行超过 60 秒。"
        : "应用输出过大，请控制文件和日志大小。",
      422
    );
  if (result.exitCode !== 0) {
    const detail = (result.stderr || "")
      .split("\n")
      .filter((l) => /Error:|Exception:|not found|^ModuleNotFound/.test(l))
      .slice(-3)
      .join("\n")
      .slice(-700);
    throw new AppError(
      test
        ? "沙箱测试失败。" + (detail || "请检查依赖和入口。")
        : "应用运行失败，请联系应用作者。",
      422
    );
  }
  try {
    const value = output.parse(JSON.parse(result.stdout || ""));
    return { ...value, body: Buffer.from(value.body, "base64") };
  } catch {
    throw new AppError("应用返回格式异常，请检查后端输出。", 422);
  }
}

export async function testBackend(build: string, backend: Backend) {
  for (const c of backend.spec.tests) {
    const result = await invoke(
      build,
      backend,
      c.method,
      c.path,
      Buffer.from(JSON.stringify(c.json ?? {})),
      "application/json",
      true
    );
    if (result.status >= 300)
      throw new AppError(
        `接口 ${c.method} ${c.path} 测试返回 ${result.status}，请检查路径、请求参数和后端逻辑。`,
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
          c.path + " 没有返回含幻灯片的 PPTX，请直接返回生成的文件。",
          422
        );
      }
    }
  }
  await fs.mkdir(root("manifests"), { recursive: true });
  await fs.writeFile(meta(build), JSON.stringify(backend));
}
export async function serveBackend(build: string, req: Request, res: Response) {
  const backend = await readBackend(build);
  if (!backend) return false;
  const url = req.originalUrl;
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
