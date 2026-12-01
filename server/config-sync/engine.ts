import crypto from "node:crypto";
import type { ConfigFiles } from "./files.ts";
import type { ConfigDatabase } from "./database.ts";
import type { SyncState, Resolution } from "./values.ts";
import { errorMessage } from "../utils/errors/message.ts";
interface Item {
  key: string;
  name: string;
  status: string;
  fileHash: string | null;
  databaseHash: string | null;
  error?: string;
}
interface Options {
  files: ConfigFiles;
  database: ConfigDatabase;
  loadState: () => Promise<SyncState>;
  saveState: (state: SyncState) => Promise<void>;
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical((value as Record<string, unknown>)[key])])
    );
  return value;
}

function hash(value: unknown) {
  return value == null
    ? null
    : crypto
        .createHash("sha256")
        .update(JSON.stringify(canonical(value)))
        .digest("hex");
}

// One queue covers reconciliation and application saves. No polling work overlaps.
class Synchronizer {
  readonly files: ConfigFiles;
  readonly database: ConfigDatabase;
  readonly loadState: Options["loadState"];
  readonly saveState: Options["saveState"];
  queue: Promise<unknown>;
  state: SyncState | null;
  items: Item[];
  lastCheckedAt: string | null;
  error: string | null;
  constructor({ files, database, loadState, saveState }: Options) {
    this.files = files;
    this.database = database;
    this.loadState = loadState;
    this.saveState = saveState;
    this.queue = Promise.resolve();
    this.state = null;
    this.items = [];
    this.lastCheckedAt = null;
    this.error = null;
  }

  exclusive<T>(fn: () => Promise<T>) {
    const result = this.queue.then(fn);
    this.queue = result.catch(() => {});
    return result;
  }

  async scan(resolution: Resolution | null = null) {
    // Reload the durable baseline so a failed state write is retried after a scan.
    this.state = await this.loadState();
    let saved = JSON.stringify(this.state);
    const disk = await this.files.list();
    const db = await this.database.list(this.state, disk);
    const keys = [
      ...new Set([
        ...Object.keys(db),
        ...Object.keys(disk),
        ...Object.keys(this.state.entries),
      ]),
    ];
    // Skills must exist before agents can reference them.
    keys.sort(
      (a, b) =>
        Number(!a.startsWith("skills/")) - Number(!b.startsWith("skills/")) ||
        Number(a.startsWith("agents/")) - Number(b.startsWith("agents/")) ||
        a.localeCompare(b)
    );
    this.items = [];
    let matched = !resolution;
    for (const key of keys) {
      const entry = this.state.entries[key];
      const file = disk[key];
      const database = db[key];
      const fileHash = hash(file?.value);
      const databaseHash = hash(database?.value);
      const base = entry?.hash ?? null;
      const item: Item = {
        key,
        name:
          typeof database?.value === "object" && "name" in database.value
            ? database.value.name
            : key,
        status: "synced",
        fileHash,
        databaseHash,
      };
      try {
        if (file?.error) throw new Error(file.error);
        let direction = null;
        if (resolution?.key === key) {
          matched = true;
          if (
            resolution.fileHash !== fileHash ||
            resolution.databaseHash !== databaseHash
          )
            throw new Error("内容已变化，请刷新后重新选择版本。");
          direction = resolution.side;
        } else if (fileHash === databaseHash && fileHash) {
          direction = "equal";
        } else if (entry && !file) {
          throw new Error(
            "配置文件缺失。请恢复文件，或使用数据库版本重新导出。"
          );
        } else if (entry && !database) {
          throw new Error("数据库记录缺失。请使用文件版本恢复配置。");
        } else if (!entry) {
          direction =
            file && database ? "conflict" : file ? "file" : "database";
        } else if (fileHash === base) {
          direction = "database";
        } else if (databaseHash === base) {
          direction = "file";
        } else {
          direction = "conflict";
        }

        if (direction === "conflict") {
          item.status = "conflict";
        } else if (direction === "file") {
          if (file?.value === undefined) throw new Error("文件版本不存在。");
          await this.files.verify(key, fileHash);
          const id = await this.database.put(
            key,
            file.value,
            database?.id,
            this.state
          );
          this.state.entries[key] = { id, hash: fileHash };
        } else if (direction === "database") {
          if (!database) throw new Error("数据库版本不存在。");
          await this.files.verify(key, fileHash);
          await this.files.write(key, database.value, fileHash);
          this.state.entries[key] = { id: database.id, hash: databaseHash };
        } else if (direction === "equal") {
          this.state.entries[key] = { id: database.id, hash: databaseHash };
        }
        // Persist after each object so a later failure does not lose progress.
        if (JSON.stringify(this.state) !== saved) {
          await this.saveState(this.state);
          saved = JSON.stringify(this.state);
        }
      } catch (error) {
        item.status = "error";
        item.error = errorMessage(error);
      }
      this.items.push(item);
    }
    if (!matched) throw new Error("配置不存在，请刷新后重试。");
    this.lastCheckedAt = new Date().toISOString();
    this.error = null;
    return this.status();
  }

  reconcile(resolution: Resolution | null = null) {
    return this.exclusive(async () => {
      try {
        return await this.scan(resolution);
      } catch (error) {
        this.error = errorMessage(error);
        throw error;
      }
    });
  }

  status() {
    return {
      items: this.items,
      lastCheckedAt: this.lastCheckedAt,
      error: this.error,
    };
  }
}

export { Synchronizer, hash };
