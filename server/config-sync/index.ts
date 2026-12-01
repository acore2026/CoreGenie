import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import YAML from "yaml";
import { Synchronizer, hash } from "./engine.ts";
import { ConfigFiles, validKey } from "./files.ts";
import { ConfigDatabase } from "./database.ts";
import type { SyncState, Resolution, ConfigValue } from "./values.ts";
import prisma from "../utils/prisma/index.ts";
import type { Prisma } from "@prisma/client";
import { errorMessage } from "../utils/errors/message.ts";
const context = new AsyncLocalStorage<boolean>();
let instance: Synchronizer | null = null;
let timer: NodeJS.Timeout | null = null;
const enabled = () => process.env.AGENT_CONFIG_SYNC_ENABLED === "true";

function getSynchronizer() {
  if (!enabled()) return null;
  if (instance) return instance;
  const directory = process.env.AGENT_CONFIG_SYNC_DIR;
  if (!directory || !path.isAbsolute(directory))
    throw new Error("请配置绝对路径 AGENT_CONFIG_SYNC_DIR。");
  const root = path.resolve(directory);
  const label = `agent_config_sync_${hash(root)}`;
  const saveState = async (
    state: SyncState,
    client: Prisma.TransactionClient = prisma
  ) => {
    const value = JSON.stringify(state);
    await client.system_settings.upsert({
      where: { label },
      create: { label, value },
      update: { value },
    });
  };
  instance = new Synchronizer({
    files: new ConfigFiles(root),
    database: new ConfigDatabase(prisma, saveState),
    loadState: async () => {
      const record = await prisma.system_settings.findUnique({
        where: { label },
      });
      return record?.value
        ? JSON.parse(record.value)
        : { entries: {}, keys: {} };
    },
    saveState,
  });
  return instance;
}

async function reconcile(resolution: Resolution | null = null) {
  const sync = getSynchronizer();
  if (!sync) return status();
  await context.run(true, () => sync.reconcile(resolution));
  return status();
}

function status() {
  try {
    const sync = getSynchronizer();
    return {
      enabled: enabled(),
      directory: process.env.AGENT_CONFIG_SYNC_DIR || null,
      ...(sync?.status() || { items: [] }),
    };
  } catch (error) {
    return { enabled: enabled(), items: [], error: errorMessage(error) };
  }
}

// Wrap only shared configuration writes. Nested saves/imports reuse the same lock.
function synchronizeWrites<M extends object, K extends keyof M>(
  model: M,
  methods: K[],
  relevant: (...args: never[]) => boolean = () => true
) {
  for (const method of methods) {
    const original = model[method];
    if (typeof original !== "function")
      throw new TypeError("Expected model method");
    const wrapped = async function (this: M, ...args: never[]) {
      if (!enabled() || context.getStore() || !relevant(...args))
        return original.apply(this, args);
      const sync = getSynchronizer();
      if (!sync) return original.apply(this, args);
      return sync.exclusive(() =>
        context.run(true, async () => {
          const result = await original.apply(this, args);
          try {
            await sync.scan();
          } catch (error) {
            sync.error = errorMessage(error);
          }
          return result;
        })
      );
    };
    Object.assign(model, { [method]: wrapped });
  }
}

async function detail(key: string) {
  validKey(key);
  const sync = getSynchronizer();
  if (!sync) throw new Error("尚未启用配置同步。");
  return sync.exclusive(() =>
    context.run(true, async () => {
      if (!sync.state) sync.state = await sync.loadState();
      const disk = await sync.files.list();
      const database = (await sync.database.list(sync.state, disk))[key];
      const file = disk[key];
      return {
        key,
        file: preview(file?.value),
        database: preview(database?.value),
        fileHash: hash(file?.value),
        databaseHash: hash(database?.value),
        error: file?.error || null,
      };
    })
  );
}

function preview(value: ConfigValue | undefined) {
  if (value == null || typeof value === "string") return value ?? null;
  if (!("skillMd" in value)) return YAML.stringify(value, { lineWidth: 0 });
  const resources = Object.entries(value.files || {}).map(([name, encoded]) => {
    const bytes = Buffer.from(encoded, "base64");
    const digest = createHash("sha256").update(bytes).digest("hex");
    const content = bytes.includes(0)
      ? "[二进制文件]"
      : bytes.toString("utf8").slice(0, 24000);
    return `\n--- ${name} (${bytes.length} bytes, SHA256 ${digest}) ---\n${content}${!bytes.includes(0) && bytes.toString("utf8").length > 24000 ? "\n[预览已截断，请在仓库中查看完整文件]" : ""}`;
  });
  return `${value.skillMd}\narchived: ${value.archived}\n${resources.join("\n")}`;
}

function start() {
  if (!enabled() || timer) return;
  const tick = async () => {
    try {
      await reconcile();
    } catch (error) {
      console.error(`[config-sync] ${errorMessage(error)}`);
    }
    if (timer) {
      timer = setTimeout(tick, 2000);
      timer.unref();
    }
  };
  timer = setTimeout(tick, 0);
  timer.unref();
}

function stop() {
  if (timer) clearTimeout(timer);
  timer = null;
}

export { enabled, start, stop, status, reconcile, detail, synchronizeWrites };
