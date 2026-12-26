import fs from "node:fs/promises";
import path from "node:path";
import AdmZip from "adm-zip";
import { z } from "zod";
import { serverRoot } from "../../utils/paths.mts";
import { AppError } from "./storage.ts";

const check = z.strictObject({
  method: z.enum(["GET", "POST"]),
  path: z
    .string()
    .regex(/^\/(?!\/|_cg\/)[!-~]*$/)
    .max(500),
  json: z.record(z.string(), z.unknown()).optional(),
  pptx: z.boolean().optional(),
});
const common = {
  schemaVersion: z.literal(1),
  llm: z.boolean().optional(),
  publicDir: z.string().regex(/^(\.|[\w-]+(\/[\w-]+)*)$/),
};
const python = { ...common, tests: z.array(check).min(1).max(4) };
export const contract = z.discriminatedUnion("runtime", [
  z.strictObject({ ...common, runtime: z.literal("static") }),
  z.strictObject({
    ...python,
    runtime: z.literal("python-job"),
    entry: z.string().regex(/^[\w.]+:\w+$/),
    filename: z
      .string()
      .regex(/^[\w-][\w.-]{0,95}$/)
      .optional(),
  }),
  z.strictObject({
    ...python,
    runtime: z.literal("python-web"),
    entry: z.string().regex(/^([\w.]+:\w+|[\w-]+\.py)$/),
    port: z.number().int().min(1024).max(65535),
  }),
]);
export type Spec = z.infer<typeof contract>;
export type Files = Map<string, Buffer>;
export function specOf(value: unknown) {
  const parsed = contract.safeParse(value);
  if (!parsed.success)
    throw new AppError(
      "coregenie.json 不符合契约，请对照开发指南检查 " +
        parsed.error.issues.map((i) => i.path.join(".") || i.message).join("、")
    );
  const spec = parsed.data;
  if (spec.runtime !== "static") {
    if (spec.publicDir === ".")
      throw new AppError("请将 Python 项目的网页放入独立目录，如 static。");
    if (
      spec.runtime === "python-job" &&
      spec.tests.some((c) => c.method !== "POST" || c.path !== "/api/run")
    )
      throw new AppError("后台任务的测试必须 POST /api/run。");
  }
  return spec;
}
const skill = path.resolve(
  serverRoot,
  "../agent-config/skills/coregenie-app-adapter"
);
export const resource = (file: string) =>
  fs.readFile(path.join(skill, file), "utf8");
export const exampleSpec = specOf({
  schemaVersion: 1,
  runtime: "python-web",
  publicDir: "static",
  entry: "main:app",
  port: 8000,
  tests: [
    {
      method: "POST",
      path: "/generate",
      json: { title: "CoreGenie" },
      pptx: true,
    },
  ],
});
export async function guide() {
  const text = await resource("references/contract.md");
  const schema = z.toJSONSchema(contract, { io: "input" });
  const sdk = (
    await fs.readFile(
      path.join(skill, "../coregenie-app-builder/SKILL.md"),
      "utf8"
    )
  )
    .split("---")
    .at(-1);
  return {
    version: exampleSpec.schemaVersion,
    text,
    prompt: [
      text,
      "coregenie.json",
      JSON.stringify(schema),
      JSON.stringify(exampleSpec, null, 2),
      sdk,
    ].join("\n\n"),
  };
}
export async function modelExample() {
  const spec = specOf({
    schemaVersion: 1,
    runtime: "python-job",
    publicDir: "static",
    llm: true,
    entry: "main:run",
    tests: [
      {
        method: "POST",
        path: "/api/run",
        json: { text: "请于今天下午六点前提交本周的工作总结。" },
      },
    ],
  });
  return archive(
    new Map([
      ["coregenie.json", Buffer.from(JSON.stringify(spec, null, 2))],
      ["requirements.txt", Buffer.from("openai\n")],
      ["main.py", Buffer.from(await resource("references/llm.py"))],
      ["static/index.html", Buffer.from(await resource("references/llm.html"))],
      [
        "static/style.css",
        Buffer.from(await resource("references/example.css")),
      ],
    ])
  );
}
export async function example(legacy = false) {
  const zip = new AdmZip();
  for (const [to, from] of [
    ["main.py", "py"],
    ["static/index.html", "html"],
    ["static/style.css", "css"],
  ]) {
    zip.addFile(
      to,
      await fs.readFile(path.join(skill, "references/example." + from))
    );
  }
  zip.addFile("requirements.txt", Buffer.from("Flask\npython-pptx\n"));
  if (legacy)
    zip.addFile(
      "start.bat",
      Buffer.from(
        "@echo off\r\ncd /d %~dp0\r\npython -m flask --app main:app run --port 8000\r\n"
      )
    );
  else
    zip.addFile(
      "coregenie.json",
      Buffer.from(JSON.stringify(exampleSpec, null, 2))
    );
  return zip.toBuffer();
}
export function allowed(name: string) {
  return (
    name.length < 420 &&
    !/[\\:\p{Cc}]/u.test(name) &&
    name
      .split("/")
      .every(
        (p) =>
          p &&
          !p.startsWith(".") &&
          !["node_modules", "venv", "__pycache__", "__MACOSX"].includes(p)
      ) &&
    !/\.(pem|key|pyc|pfx)$/i.test(name)
  );
}
export function readProject(file: Express.Multer.File): Files {
  if (/\.html?$/i.test(file.originalname))
    return new Map([["index.html", file.buffer]]);
  if (!/\.zip$/i.test(file.originalname))
    throw new AppError("请选择 HTML 或 ZIP 文件。");
  try {
    const all = new AdmZip(file.buffer).getEntries();
    if (
      all.some((e) =>
        /^(?:[a-z]:|[\\/])|(?:^|[\\/])\.\.(?:$|[\\/])/i.test(e.entryName)
      )
    )
      throw new AppError("压缩包内有无效路径，请重新打包。");
    const entries = all.filter((e) => !e.isDirectory && allowed(e.entryName));
    if (
      entries.length > 5000 ||
      entries.reduce((n, e) => n + e.header.size, 0) > 256 * 1024 * 1024
    )
      throw new AppError("解压后请控制在 5000 个文件、256 MB 以内。");
    const files: Files = new Map();
    const first = entries[0]?.entryName.split("/")[0] + "/";
    const prefix = entries.every((e) => e.entryName.startsWith(first))
      ? first
      : "";
    for (const entry of entries) {
      const name = entry.entryName.slice(prefix.length);
      if (files.has(name)) throw new AppError("重复文件：" + name);
      files.set(name, entry.getData());
    }
    return files;
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError("无法解压，请上传完整、未加密的 ZIP。");
  }
}
export function archive(files: Files) {
  const zip = new AdmZip();
  for (const [name, data] of files) zip.addFile(name, data);
  return zip.toBuffer();
}
export function infer(files: Files): Spec {
  const declared = files.get("coregenie.json");
  if (declared) {
    try {
      return specOf(JSON.parse(declared.toString().replace(/^\uFEFF/, "")));
    } catch (e) {
      if (e instanceof AppError) throw e;
      const position =
        e instanceof SyntaxError
          ? e.message.match(/line (\d+) column (\d+)/)
          : null;
      const hint = position
        ? "错误在第 " + position[1] + " 行、第 " + position[2] + " 列附近。"
        : e instanceof SyntaxError && /end of JSON/i.test(e.message)
          ? "文件结尾不完整，请检查引号和括号。"
          : "";
      throw new AppError("请检查 coregenie.json 的 JSON 格式。" + hint);
    }
  }
  const names = [...files.keys()];
  const dir = ["dist", "build", "static", "public", "."].find((d) =>
    files.has(d === "." ? "index.html" : d + "/index.html")
  );
  const candidates = names.filter((n) => /^[\w-]+\.py$/.test(n));
  if (!candidates.length) {
    if (
      !dir ||
      (dir === "." &&
        files.has("package.json") &&
        /src=["']\/?src\//.test(String(files.get("index.html"))))
    )
      throw new AppError(
        "没有可运行的 index.html。Vue 或 React 请先构建并上传 dist，或选择 AI 适配。"
      );
    return specOf({ schemaVersion: 1, runtime: "static", publicDir: dir });
  }
  const bat = files.get("start.bat")?.toString() || "";
  const py =
    bat.match(/(?:python(?:\.exe)?|py)\s+([\w-]+\.py)/i)?.[1] ||
    candidates.find((n) => /^(main|app|server)\.py$/.test(n)) ||
    candidates[0];
  const code = files.get(py)?.toString() || "";
  const symbol = code.match(
    /^\s*(\w+)\s*=\s*(?:\w+\.)?(?:Flask|FastAPI)\s*\(/m
  )?.[1];
  const entry =
    bat.match(/(?:uvicorn|--app)\s+([\w.]+:\w+)/i)?.[1] ||
    (symbol ? py.slice(0, -3) + ":" + symbol : py);
  const port = Number(
    (bat + "\n" + code).match(/(?:--port[=\s]+|port\s*=\s*)(\d+)/i)?.[1] || 8000
  );
  if (!dir || dir === ".")
    throw new AppError(
      "请将网页放入 static 目录，或使用 AI 适配生成独立网页。"
    );
  const route = code.match(
    /@\w+\.(?:post|route(?=[^\n]*POST))\(\s*['"]([^'"]+)['"]/i
  )?.[1];
  const ppt = code.includes("pptx") && route;
  return specOf({
    schemaVersion: 1,
    runtime: "python-web",
    publicDir: dir,
    entry,
    port,
    tests: ppt
      ? [
          {
            method: "POST",
            path: route,
            json: { title: "CoreGenie" },
            pptx: true,
          },
        ]
      : [{ method: "GET", path: "/" }],
  });
}
