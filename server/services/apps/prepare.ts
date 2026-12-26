import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { adapt } from "./adapter.ts";
import {
  archive,
  infer,
  readProject,
  type Files,
  type Spec,
} from "./contract.ts";
import { meta, sourceDir, testBackend } from "./python.ts";
import { AppError, root } from "./storage.ts";

export type Preparation = {
  idea?: string;
  ai?: boolean;
  preview?: boolean;
  report?: {
    spec: Spec;
    summary: string;
    changed: string[];
    ai: boolean;
    repaired: boolean;
  };
};
export function packagePath(build: string) {
  return root("packages", build + ".zip");
}
// Reject obvious inline credentials before the project can reach the adapter
// or the public assets. Local .env files are already excluded by readProject.
function checkModelKeys(files: Files) {
  for (const [name, bytes] of files) {
    if (
      !/\.(?:py|html?|[cm]?[jt]sx?|vue|json|ya?ml|toml|ini|bat|cmd|sh|env|txt)$/i.test(
        name
      )
    )
      continue;
    if (
      /\bsk-[\w-]{16,}|\b(?:(?:llm|openai)_)?api_?key["']?\s*[:=]\s*["'][^"'\s]{8,}["']|\b(?:llm|openai)_api_key\s*=\s*[\w-]{10,}\s*$/im.test(
        bytes.toString()
      )
    )
      throw new AppError(
        name +
          ' 中疑似写入了个人模型密钥。请删除密钥，Python 改用 os.environ["LLM_API_KEY"]，网页使用 cg.llm.chat()。'
      );
  }
}
export async function removeBuild(build: string) {
  await Promise.all(
    [
      root("releases", build),
      sourceDir(build),
      meta(build),
      packagePath(build),
    ].map((dir) => fs.rm(dir, { recursive: true, force: true }))
  );
}
async function store(dir: string, name: string, bytes: Buffer) {
  const dest = path.resolve(dir, name);
  if (!dest.startsWith(dir + path.sep)) throw new AppError("文件路径无效。");
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.writeFile(dest, bytes, { flag: "wx" });
}
async function buildProject(files: Files, build: string, spec: Spec) {
  const prefix = spec.publicDir === "." ? "" : spec.publicDir + "/";
  if (!files.get(prefix + "index.html")?.length)
    throw new AppError(
      "找不到入口 " + prefix + "index.html，请检查 publicDir。"
    );
  const html = files.get(prefix + "index.html")!.toString();
  if (
    /<script[^>]+src=["'](?:\.?\/)?src\/[^"']+\.(?:tsx?|jsx|vue)["']/i.test(
      html
    )
  )
    throw new AppError(
      "网页引用了未编译的源码，请先运行前端构建命令，再把 dist 中的文件打包。"
    );
  const web = root("releases", build);
  for (const [key, bytes] of files) {
    if (
      !key.startsWith(prefix) ||
      /\.(?:py|bat|cmd|sh|ps1|ini|sqlite|db)$|(^|\/)(?:requirements\.txt|coregenie\.json)$/i.test(
        key
      )
    )
      continue;
    await store(web, key.slice(prefix.length), bytes);
  }
  if (spec.llm) await store(web, ".llm", Buffer.alloc(0));
  if (spec.runtime === "static") return;
  const entry = spec.entry.includes(":")
    ? spec.entry.split(":")[0].replaceAll(".", "/") + ".py"
    : spec.entry;
  if (!files.has(entry))
    throw new AppError("找不到 Python 入口 " + entry + "，请检查 entry。");
  if (!files.has("requirements.txt"))
    throw new AppError(
      "请在包根目录提供 requirements.txt，只有标准库时可留空。"
    );
  const hash = createHash("sha256");
  for (const [key, bytes] of files)
    hash.update(JSON.stringify([key, bytes.length])).update(bytes);
  const digest = hash.digest("hex");
  const dir = path.join(sourceDir(build), digest);
  for (const [key, bytes] of files) await store(dir, key, bytes);
  await testBackend(build, { spec, digest });
}

export async function prepare(
  build: string,
  file: Express.Multer.File | undefined,
  options: Preparation
) {
  const files = file ? readProject(file) : new Map<string, Buffer>();
  checkModelKeys(files);
  if (!files.size && !options.idea)
    throw new AppError("没有可导入的项目文件。");
  const useAI = Boolean(
    options.idea ||
    (options.ai &&
      !files.has("coregenie.json") &&
      [...files.keys()].some((n) =>
        /\.(py|bat|tsx?|jsx|vue)$|package\.json$/i.test(n)
      ))
  );
  let problem = "",
    summary = "",
    changed: string[] = [],
    ai = false;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      if (useAI) {
        try {
          const answer = await adapt(files, options.idea || "", problem);
          checkModelKeys(files);
          summary = answer.summary;
          changed.push(...answer.changed);
          ai = true;
        } catch (e) {
          if (
            !(e instanceof AppError) ||
            options.idea ||
            e.status !== 503 ||
            attempt
          )
            throw e;
          summary = e.message + " 已改用本地规则识别并测试。";
        }
      }
      const spec = infer(files);
      if (
        spec.llm === undefined &&
        [...files].some(
          ([name, bytes]) =>
            /\.(py|html?|m?js)$/i.test(name) &&
            /\bcg\.llm\b|\b(?:LLM|OPENAI)_(?:API_KEY|BASE_URL|MODEL)\b|\b(?:from|import) openai\b/.test(
              bytes.toString()
            )
        )
      )
        spec.llm = true;
      if (
        spec.runtime === "static" &&
        [...files.keys()].some((n) => n.endsWith(".py")) &&
        useAI
      )
        throw new AppError(
          "识别到 Python 后端，请保留业务接口并声明 Python 运行方式。"
        );
      if (
        spec.runtime !== "static" &&
        /^\s*python[-_]pptx\b/im.test(
          files.get("requirements.txt")?.toString() || ""
        ) &&
        !spec.tests.some((c) => c.pptx)
      )
        throw new AppError(
          "请提供生成 PPT 的测试参数，设置 pptx 为 true，验证文件下载。"
        );
      files.set("coregenie.json", Buffer.from(JSON.stringify(spec, null, 2)));
      await buildProject(files, build, spec);
      if (options.preview) {
        await fs.mkdir(root("packages"), { recursive: true });
        await fs.writeFile(packagePath(build), archive(files));
      }
      options.report = {
        spec,
        summary,
        changed: [...new Set(changed)],
        ai,
        repaired: attempt > 0,
      };
      return;
    } catch (e) {
      if (
        !useAI ||
        attempt ||
        !(e instanceof AppError) ||
        e.status === 503 ||
        e.message.includes("镜像未提供")
      ) {
        if (problem && e instanceof AppError)
          throw new AppError(problem + "\n再次检查：" + e.message, 422);
        throw e;
      }
      problem = e.message;
      await removeBuild(build);
    }
  }
}
