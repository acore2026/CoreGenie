import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import YAML from "yaml";
import {
  loadPackage,
  parseSkillMarkdown,
  normalizePackagePath,
} from "../agent-skills/package.ts";
import { hash } from "./engine.ts";
import {
  agentValue,
  quickTaskValue,
  type FilesList,
  type ConfigValue,
} from "./values.ts";
import { errorMessage } from "../utils/errors/message.ts";
function missing(error: unknown) {
  return (
    !!error &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "ENOENT"
  );
}
const KEY = /^(agents|skills|quick-tasks)\/[a-z0-9]+(?:-[a-z0-9]+)*$/;
function validKey(key: string) {
  if (key !== "global-prompt" && !KEY.test(key))
    throw new Error("无效的配置标识。");
}

async function assertSafe(root: string, target: string) {
  const relative = path.relative(root, target);
  if (relative.startsWith("..") || path.isAbsolute(relative))
    throw new Error("配置路径超出同步目录。");
  let current = root;
  for (const part of ["", ...relative.split(path.sep).filter(Boolean)]) {
    current = path.join(current, part);
    try {
      if ((await fs.lstat(current)).isSymbolicLink())
        throw new Error("同步目录中不能使用符号链接。");
    } catch (error) {
      if (!missing(error)) throw error;
    }
  }
}

async function atomicWrite(
  target: string,
  content: string,
  beforeReplace: (() => Promise<void>) | null = null
) {
  await fs.mkdir(path.dirname(target), { recursive: true });
  const temporary = `${target}.sync-${crypto.randomUUID()}`;
  try {
    await fs.writeFile(temporary, content);
    if (beforeReplace) await beforeReplace();
    await fs.rename(temporary, target);
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

function skillSource(source: string) {
  const parsed = parseSkillMarkdown(source);
  if (!parsed.valid || !parsed.manifest)
    throw new Error(parsed.errors.join(" "));
  const archived =
    "archived" in parsed.manifest ? parsed.manifest.archived : undefined;
  if (archived != null && typeof archived !== "boolean")
    throw new Error("archived 必须是 true 或 false。");
  const match = source
    .replace(/\r\n/g, "\n")
    .match(/^---\n([\s\S]*?)\n---([\s\S]*)$/);
  if (!match) throw new Error("Skill 文件缺少有效的元数据。");
  return {
    skillMd: `---\n${match[1].replace(/^archived:[^\n]*(?:\n|$)/m, "")}\n---${match[2]}`,
    archived: archived === true,
  };
}

class ConfigFiles {
  readonly root: string;
  constructor(root: string) {
    this.root = path.resolve(root);
  }

  target(key: string) {
    validKey(key);
    return path.join(
      this.root,
      key === "global-prompt"
        ? "global-prompt.md"
        : key.startsWith("agents/") || key.startsWith("quick-tasks/")
          ? `${key}.yaml`
          : key
    );
  }

  async read(key: string): Promise<ConfigValue> {
    const target = this.target(key);
    await assertSafe(this.root, target);
    if (key.startsWith("skills/")) {
      const pkg = await loadPackage(target);
      if (!pkg.valid) throw new Error(pkg.errors.join(" "));
      const files: Record<string, string> = {};
      for (const file of pkg.files) {
        if (file.path === "SKILL.md") continue;
        files[file.path] = (
          await fs.readFile(path.join(target, file.path))
        ).toString("base64");
      }
      return { ...skillSource(pkg.source), files };
    }
    if ((await fs.stat(target)).size > 1024 * 1024)
      throw new Error("配置文件不能超过 1 MiB。");
    const source = await fs.readFile(target, "utf8");
    if (key === "global-prompt") {
      if (source.length > 40000)
        throw new Error("全局提示词不能超过 40000 字符。");
      return source.trim();
    }
    const value = YAML.parse(source, { uniqueKeys: true, maxAliasCount: 0 });
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error("Agent 配置必须是 YAML 对象。");
    return key.startsWith("quick-tasks/")
      ? quickTaskValue(value)
      : agentValue(value);
  }

  async list() {
    await assertSafe(this.root, this.root);
    const values: FilesList = {};
    const keys = ["global-prompt"];
    for (const kind of ["agents", "skills", "quick-tasks"]) {
      const directory = path.join(this.root, kind);
      await assertSafe(this.root, directory);
      const entries = await fs
        .readdir(directory, { withFileTypes: true })
        .catch((error) => {
          if (missing(error)) return [];
          throw error;
        });
      for (const entry of entries) {
        if (kind === "skills" && entry.name.startsWith(".backup-")) {
          const target = path.join(directory, entry.name.slice(8));
          await assertSafe(this.root, target);
          const exists = await fs
            .lstat(target)
            .then(() => true)
            .catch((error) => {
              if (missing(error)) return false;
              throw error;
            });
          if (!exists) {
            await fs.rename(path.join(directory, entry.name), target);
            keys.push(`skills/${entry.name.slice(8)}`);
          }
          continue;
        }
        if (entry.name.startsWith(".")) continue;
        if (
          (kind === "agents" || kind === "quick-tasks") &&
          !entry.name.endsWith(".yaml")
        )
          continue;
        const key = `${kind}/${kind === "agents" || kind === "quick-tasks" ? entry.name.slice(0, -5) : entry.name}`;
        keys.push(key);
      }
    }
    for (const key of keys) {
      try {
        values[key] = { value: await this.read(key) };
      } catch (error) {
        // A missing SKILL.md is an incomplete package, not a deleted definition.
        if (missing(error) && !key.startsWith("skills/")) continue;
        values[key] = { error: errorMessage(error) };
      }
    }
    return values;
  }

  async verify(key: string, expected: string | null) {
    let current = null;
    try {
      current = hash(await this.read(key));
    } catch (error) {
      if (!missing(error)) throw error;
    }
    if (current !== expected)
      throw new Error("文件仍在修改，将在下次扫描时重试。");
  }

  async write(key: string, value: ConfigValue, expectedHash?: string | null) {
    const target = this.target(key);
    await assertSafe(this.root, target);
    if (!key.startsWith("skills/")) {
      await atomicWrite(
        target,
        typeof value === "string"
          ? value
          : YAML.stringify(value, { lineWidth: 0 }),
        expectedHash === undefined ? null : () => this.verify(key, expectedHash)
      );
      return;
    }
    await fs.mkdir(path.dirname(target), { recursive: true });
    const stage = await fs.mkdtemp(path.join(path.dirname(target), ".sync-"));
    const backup = path.join(
      path.dirname(target),
      `.backup-${path.basename(target)}`
    );
    try {
      if (typeof value !== "object" || !("skillMd" in value))
        throw new Error("Skill 内容无效。");
      const source = value.skillMd.replace(
        /^---\n/,
        `---\narchived: ${value.archived === true}\n`
      );
      await fs.writeFile(path.join(stage, "SKILL.md"), source);
      for (const [name, content] of Object.entries(value.files)) {
        const destination = path.join(stage, normalizePackagePath(name));
        await fs.mkdir(path.dirname(destination), { recursive: true });
        await fs.writeFile(destination, Buffer.from(content, "base64"));
      }
      // The backup also makes a crash between directory renames recoverable.
      if (expectedHash !== undefined) await this.verify(key, expectedHash);
      await assertSafe(this.root, backup);
      // A prior completed replacement may have left its backup after a crash.
      await fs.rm(backup, { recursive: true, force: true });
      await fs.rename(target, backup).catch((error) => {
        if (!missing(error)) throw error;
      });
      await fs.rename(stage, target);
      await fs.rm(backup, { recursive: true, force: true });
    } finally {
      await fs.rm(stage, { recursive: true, force: true });
    }
  }
}

export { ConfigFiles, atomicWrite, skillSource, validKey };
