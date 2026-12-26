import fs from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { build, type BuildOptions, type Loader } from "esbuild";
import sharp from "sharp";
import { serverRoot } from "../../utils/paths.mts";
import { workspaceFilesystemRoot } from "../../utils/workspaceAgentInstructions.ts";

const requireLibrary = createRequire(import.meta.url);
const scripts = path.resolve(
  serverRoot,
  "../agent-config/skills/tool-app-builder/scripts"
);
const ignored = new Set([".git", "__pycache__", "node_modules", ".venv"]);
export const marketRoot = () =>
  path.join(path.dirname(workspaceFilesystemRoot(1)!), ".tool-market");

async function readSource(workspaceId: number, directory: string) {
  if (!/^tool-apps\/[\p{L}\p{N}_-][\p{L}\p{N}._-]{0,100}$/u.test(directory))
    throw new Error("Expected tool-apps/<name>");
  return readWorkspacePackage(workspaceId, directory, {
    file: 8 * 1024 * 1024,
    total: 24 * 1024 * 1024,
    count: 512,
  });
}

export async function readWorkspacePackage(
  workspaceId: number,
  directory: string,
  limits: { file: number; total: number; count: number }
) {
  if (!/^[a-z-]+\/[\p{L}\p{N}_-][\p{L}\p{N}._-]{0,100}$/u.test(directory))
    throw new Error("Invalid workspace package directory");
  const source = new Map<string, Buffer>();
  let bytes = 0;
  async function visit(
    parent: string,
    name: string,
    relative: string,
    isDir: boolean
  ) {
    const handle = await fs.open(
      path.join(parent, name),
      constants.O_RDONLY |
        constants.O_NOFOLLOW |
        constants.O_NONBLOCK |
        (isDir ? constants.O_DIRECTORY : 0)
    );
    try {
      const fd = "/proc/self/fd/" + handle.fd;
      if (isDir) {
        if (relative.split("/").length > 20)
          throw new Error("Package nesting exceeds 20 levels");
        for (const entry of (
          await fs.readdir(fd, { withFileTypes: true })
        ).sort((a, b) => a.name.localeCompare(b.name))) {
          if (ignored.has(entry.name) || entry.name.endsWith(".pyc")) continue;
          if (
            entry.name.startsWith(".") ||
            !(entry.isDirectory() || entry.isFile())
          )
            throw new Error("Unsupported package entry: " + entry.name);
          await visit(
            fd,
            entry.name,
            path.posix.join(relative, entry.name),
            entry.isDirectory()
          );
        }
      } else {
        const stat = await handle.stat();
        if (
          !stat.isFile() ||
          stat.nlink !== 1 ||
          stat.size > limits.file ||
          bytes + stat.size > limits.total ||
          source.size >= limits.count
        )
          throw new Error("Package file or size limit exceeded: " + relative);
        const data = Buffer.alloc(stat.size);
        let offset = 0;
        while (offset < data.length) {
          const read = await handle.read(
            data,
            offset,
            data.length - offset,
            offset
          );
          if (!read.bytesRead)
            throw new Error("Package changed during build. Retry preview.");
          offset += read.bytesRead;
        }
        bytes += data.length;
        source.set(relative, data);
      }
    } finally {
      await handle.close();
    }
  }
  const root = workspaceFilesystemRoot(workspaceId)!;
  const apps = await fs.open(
    path.join(root, directory.split("/")[0]),
    constants.O_DIRECTORY | constants.O_NOFOLLOW
  );
  try {
    await visit("/proc/self/fd/" + apps.fd, directory.split("/")[1], "", true);
  } finally {
    await apps.close();
  }
  return source;
}

const loaders: Record<string, Loader> = {
  ".js": "js",
  ".jsx": "jsx",
  ".ts": "ts",
  ".tsx": "tsx",
  ".css": "css",
  ".json": "json",
  ".png": "dataurl",
  ".svg": "dataurl",
  ".webp": "dataurl",
  ".jpg": "dataurl",
  ".jpeg": "dataurl",
  ".woff2": "dataurl",
};
export async function prepareBuild(
  workspaceId: number,
  directory: string,
  id: string,
  stage: string
) {
  const source = await readSource(workspaceId, directory);
  const manifest = JSON.parse(source.get("tool.json")?.toString() || "{}");
  for (const field of ["title", "summary"]) {
    for (const lang of ["zh", "en"])
      if (
        typeof manifest[field]?.[lang] !== "string" ||
        !manifest[field][lang].trim() ||
        manifest[field][lang].length > 1500
      )
        throw new Error("Invalid " + field + "." + lang);
  }
  if (
    manifest.formatVersion !== 1 ||
    !source.has(manifest.ui) ||
    !Object.keys(manifest.operations || {}).length
  )
    throw new Error("Invalid v1 manifest, UI entry or operations");
  for (const [name, op] of Object.entries(manifest.operations)) {
    if ((op as { runtime: string }).runtime !== "server-job")
      throw new Error(name + ": market currently supports server-job only");
  }
  const acceptsFiles = Object.values(manifest.operations).some((op) => {
    const input = (op as { inputSchema: unknown }).inputSchema;
    const schema =
      typeof input === "string"
        ? source.get(input)?.toString()
        : JSON.stringify(input);
    return schema?.includes("coregenie://FileRef");
  });
  const bundleOptions = {
    write: false,
    bundle: true,
    minify: true,
    jsx: "automatic",
    platform: "browser",
    tsconfigRaw: {},
    logLevel: "silent",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [
      {
        name: "tool-package",
        setup(builder) {
          builder.onResolve({ filter: /.*/ }, (args) => {
            if (args.namespace === "file") return;
            if (
              [
                "react",
                "react-dom",
                "react-dom/client",
                "react/jsx-runtime",
              ].includes(args.path)
            )
              return { path: requireLibrary.resolve(args.path) };
            const base =
              args.namespace === "tool"
                ? path.posix.dirname(args.importer)
                : "";
            if (!args.path.startsWith("./") && !args.path.startsWith("../"))
              throw new Error("Unsupported import: " + args.path);
            const target =
              args.namespace !== "tool" && args.path === "./ENTRY"
                ? manifest.ui
                : path.posix.join(base, args.path);
            const resolved = [
              target,
              ...Object.keys(loaders).map((ext) => target + ext),
              ...["tsx", "ts", "jsx", "js"].map(
                (ext) => target + "/index." + ext
              ),
            ].find((key) => source.has(key));
            if (!resolved) throw new Error("Missing local import: " + target);
            return { path: resolved, namespace: "tool" };
          });
          builder.onLoad({ filter: /.*/, namespace: "tool" }, (args) => {
            const loader = loaders[path.extname(args.path)];
            if (!loader) throw new Error("Unsupported resource: " + args.path);
            return { contents: source.get(args.path), loader };
          });
        },
      },
    ],
  } satisfies BuildOptions;
  const bundled = await build({
    ...bundleOptions,
    outfile: "app.js",
    stdin: {
      contents:
        'import React from "react"; import {createRoot} from "react-dom/client"; import App from "./ENTRY"; createRoot(document.getElementById("root")).render(React.createElement(App,{sdk:window.toolSDK}));',
      sourcefile: "boot.js",
    },
  });
  const js = bundled.outputFiles.find((f) => f.path.endsWith(".js"))!.text;
  let stylesheet = bundled.outputFiles.find((file) =>
    file.path.endsWith(".css")
  );
  let styleNotice: string | undefined;
  if (!stylesheet) {
    const ui = path.posix.parse(manifest.ui);
    const companion = path.posix.join(ui.dir, ui.name + ".css");
    if (source.has(companion)) {
      // Older tools sometimes shipped the entry's stylesheet without importing it.
      const styles = await build({
        ...bundleOptions,
        entryPoints: ["./" + companion],
        outfile: "app.css",
      });
      stylesheet = styles.outputFiles[0];
      styleNotice = `已为预览加载 ${companion}。请在 ${manifest.ui} 中添加 import ${JSON.stringify("./" + ui.name + ".css")}，再生成预览。`;
    } else {
      const adjacent = [...source.keys()].find(
        (file) => file.endsWith(".css") && path.posix.parse(file).dir === ui.dir
      );
      if (adjacent)
        styleNotice = `界面没有导入样式表。请确认是否需要 ${adjacent}，如需使用，请从界面代码导入并重新预览。`;
    }
  }
  const css = stylesheet?.text ?? "";
  const color = "#" + id.replaceAll("-", "").slice(0, 6);
  let icon = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" rx="18" fill="' +
      color +
      '"/><path d="M25 30h46v8H25zm0 15h31v8H25zm0 15h40v8H25z" fill="white"/></svg>'
  );
  if (manifest.icon) {
    const authored = source.get(manifest.icon);
    if (
      !authored ||
      !/\.(svg|png|webp)$/i.test(manifest.icon) ||
      authored.length > 512 * 1024
    )
      throw new Error("Invalid icon. Use a static SVG, PNG or WebP.");
    icon = Buffer.from(authored);
  }
  const image = sharp(icon, { limitInputPixels: 8_000_000 });
  if (!["svg", "png", "webp"].includes((await image.metadata()).format ?? ""))
    throw new Error("Unsupported icon format");
  const png = await image
    .resize(96, 96, { fit: "contain", background: "#00000000" })
    .png()
    .toBuffer();
  const listing = {
    title: { zh: manifest.title.zh, en: manifest.title.en },
    summary: { zh: manifest.summary.zh, en: manifest.summary.en },
    icon: "data:image/png;base64," + png.toString("base64"),
  };
  const output = new Map<string, Buffer>(
    [...source].map(([key, data]) => ["source/" + key, data] as const)
  );
  output.set(
    "runner.py",
    await fs.readFile(path.join(scripts, "market_runner.py"))
  );
  output.set(
    "tool_app.py",
    await fs.readFile(path.join(scripts, "tool_app.py"))
  );
  output.set(
    "view.json",
    Buffer.from(JSON.stringify({ listing, js, css, acceptsFiles }))
  );
  const hash = createHash("sha256");
  for (const [key, data] of [...output].sort(([a], [b]) => (a < b ? -1 : 1))) {
    hash.update(JSON.stringify([key, data.length])).update(data);
    const dest = path.join(stage, key);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, data, { mode: 0o644 });
  }
  await fs.chmod(stage, 0o755);
  return { digest: hash.digest("hex"), listing, styleNotice };
}
