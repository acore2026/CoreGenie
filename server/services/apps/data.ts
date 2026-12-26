import { cleanupImports } from "./imports.ts";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import db from "../../utils/prisma/index.ts";
import { AppError, root, cleanupPreviews } from "./releases.ts";

const name = z.string().trim().min(1).max(160);
const input = z.object({
  op: z.enum(["get", "set", "remove", "list", "add", "update", "delete"]),
  collection: name.optional(),
  key: name.optional(),
  value: z.json().optional(),
  version: z.number().int().positive().optional(),
});
const conflict = () =>
  new AppError("其他人已修改这条数据，请保留你的修改，刷新后对比。", 409);
function object(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new AppError("请传入一个 JSON 对象。");
  return value;
}
function record(row: {
  key: string;
  value: Prisma.JsonValue;
  version: number;
  updatedAt: Date;
  updatedBy: number;
}) {
  return {
    ...object(row.value),
    id: row.key,
    version: row.version,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
  };
}
export async function dataRequest(
  slug: string,
  userId: number,
  role: string,
  body: unknown
) {
  const { op, collection: table, key: id, value, version } = input.parse(body);
  const collection = ["get", "set", "remove"].includes(op)
    ? ""
    : name.parse(table);
  const key = op === "add" ? randomUUID() : op === "list" ? "" : name.parse(id);
  const where = { slug, collection, key };
  if (op === "list")
    return (
      await db.app_data.findMany({
        where: { slug, collection },
        orderBy: { updatedAt: "desc" },
      })
    ).map(record);
  if (op === "get")
    return (
      (await db.app_data.findUnique({ where: { slug_collection_key: where } }))
        ?.value ?? null
    );
  if (role === "viewer") throw new AppError("你只有查看权限。", 403);
  return db.$transaction(async (tx) => {
    const app = await tx.apps.update({
      where: { slug },
      data: { revision: { increment: 1 } },
    });
    const old = await tx.app_data.findUnique({
      where: { slug_collection_key: where },
    });
    if (
      (op === "update" || op === "delete" || version !== undefined) &&
      (!old || old.version !== version)
    )
      throw conflict();
    if (op === "remove" || op === "delete") {
      await tx.app_data.deleteMany({ where });
      return true;
    }
    if (value === undefined) throw new AppError("缺少数据。");
    const data = {
      version: app.revision,
      updatedBy: userId,
      value:
        op === "set"
          ? (value ?? Prisma.JsonNull)
          : { ...(old && object(old.value)), ...object(value) },
    };
    const saved = await tx.app_data.upsert({
      where: { slug_collection_key: where },
      create: { ...where, ...data },
      update: data,
    });
    return collection ? record(saved) : { version: saved.version };
  });
}

// File ids are immutable. Keep one separate copy per attachment across snapshots.
async function copyOnce(source: string, dest: string) {
  try {
    await fs.access(dest);
    return;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  const temp = dest + "." + randomUUID() + ".tmp";
  await fs.copyFile(source, temp);
  await fs.rename(temp, dest);
}
export async function snapshot(slug: string) {
  const data = await db.apps.findUniqueOrThrow({
    where: { slug },
    select: { records: true, files: true },
  });
  await fs.mkdir(root("backups", slug, "files"), { recursive: true });
  for (const { id } of data.files)
    await copyOnce(root("files", slug, id), root("backups", slug, "files", id));
  const file = Date.now() + ".json";
  await fs.writeFile(
    root("backups", slug, file + ".tmp"),
    JSON.stringify(data)
  );
  await fs.rename(
    root("backups", slug, file + ".tmp"),
    root("backups", slug, file)
  );
  return file;
}
export async function backups(slug: string) {
  return (
    await fs
      .readdir(root("backups", slug))
      .catch((e: NodeJS.ErrnoException) => {
        if (e.code === "ENOENT") return [];
        throw e;
      })
  )
    .filter((n) => /^\d+\.json$/.test(n))
    .sort()
    .reverse();
}
export async function restore(slug: string, file: string) {
  if (!(await backups(slug)).includes(file))
    throw new AppError("找不到这份备份。", 404);
  const saved: Prisma.appsGetPayload<{
    select: { records: true; files: true };
  }> = JSON.parse(await fs.readFile(root("backups", slug, file), "utf8"));
  await fs.mkdir(root("files", slug), { recursive: true });
  for (const { id } of saved.files)
    await copyOnce(root("backups", slug, "files", id), root("files", slug, id));
  await snapshot(slug);
  await db.$transaction(async (tx) => {
    const { revision } = await tx.apps.update({
      where: { slug },
      data: { revision: { increment: 1 } },
    });
    await tx.app_data.deleteMany({ where: { slug } });
    await tx.app_files.deleteMany({ where: { slug } });
    if (saved.records.length)
      await tx.app_data.createMany({
        data: saved.records.map((r) => ({
          ...r,
          slug,
          version: revision,
          value: r.value ?? Prisma.JsonNull,
        })),
      });
    if (saved.files.length)
      await tx.app_files.createMany({
        data: saved.files.map((f) => ({ ...f, slug })),
      });
  });
}

export async function maintainApps() {
  await cleanupPreviews();
  await cleanupImports();
  const apps = await db.apps.findMany({
    where: { visibility: { not: "preview" } },
    select: { slug: true },
  });
  for (const { slug } of apps) {
    try {
      const list = await backups(slug);
      if (!list.length || Date.now() - parseInt(list[0]) >= 86400000)
        await snapshot(slug);
      for (const file of list.slice(30))
        await fs.unlink(root("backups", slug, file));
    } catch (e) {
      console.error("App backup", slug, e);
    }
  }
}
