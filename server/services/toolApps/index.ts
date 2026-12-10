import fs from "node:fs/promises";
import path from "node:path";
import { Prisma, type tool_apps } from "@prisma/client";
import prisma from "../../utils/prisma/index.ts";
import { Workspace } from "../../models/workspace.ts";
import { sandbox } from "../sandbox/index.ts";
import { marketRoot, prepareBuild } from "./build.ts";

export class MarketError extends Error {
  constructor(
    public status: number,
    message: string,
    public code = "FAILED"
  ) {
    super(message);
  }
}
type Viewer = { id: number; role: string } | null;
const url = (id: string) => "/tools/apps/" + id;
function directoryFor(id: string) {
  return path.join(marketRoot(), id);
}

export async function authorizeAuthor(workspaceId: number, user: Viewer) {
  const workspace = await prisma.workspaces.findUnique({
    where: { id: workspaceId },
    select: { id: true, accessMode: true },
  });
  if (!workspace) throw new MarketError(404, "Workspace unavailable");
  if (user) {
    const access = await Workspace.accessForUser(user, workspace);
    if (!access || access === "public_readonly")
      throw new MarketError(403, "Workspace editing access required");
  }
}
function owner(row: tool_apps, user: Viewer) {
  if (row.ownerId !== (user?.id ?? null) && user?.role !== "admin")
    throw new MarketError(403, "Only the author can manage this tool");
}
async function locked<T>(
  id: string,
  mode: "edit" | "run" | "collect",
  action: (row: tool_apps, tx: Prisma.TransactionClient) => Promise<T>
) {
  return prisma.$transaction(
    async (tx) => {
      // Editors serialize with editors; published runs continue during builds.
      if (mode !== "run")
        await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${id}, 0))`;
      if (mode === "collect")
        await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${id}, 1))`;
      if (mode === "run")
        await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock_shared(hashtextextended(${id}, 1))`;
      const row = await tx.tool_apps.findUnique({ where: { id } });
      if (!row) throw new MarketError(404, "Tool unavailable");
      return action(row, tx);
    },
    { timeout: 240_000, maxWait: 15_000 }
  );
}
async function collect(row: tool_apps) {
  const root = directoryFor(row.id);
  const names = await fs.readdir(root).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return [];
    throw err;
  });
  for (const name of names) {
    if (
      (/^[a-f0-9]{64}$/.test(name) || /^stage-[A-Za-z0-9]+$/.test(name)) &&
      name !== row.preview &&
      name !== row.published
    )
      await fs.rm(path.join(root, name), { recursive: true, force: true });
  }
}
async function reclaim(id: string) {
  await locked(id, "collect", (row) => collect(row));
}

async function execute(row: tool_apps, build: string, request: object) {
  const code = JSON.stringify(request);
  if (Buffer.byteLength(code) > 18 * 1024 * 1024)
    throw new MarketError(413, "Operation input exceeds 18 MiB");
  const result = await sandbox.run({
    language: "tool-app",
    toolId: row.id,
    build,
    code,
    workspaceId: row.workspaceId,
    timeoutSeconds: 60,
  });
  if (result.timedOut || result.truncated || result.exitCode !== 0)
    throw new MarketError(
      422,
      result.timedOut
        ? "Operation timed out"
        : result.truncated
          ? "Operation output exceeds 18 MiB"
          : (result.stderr || "Sandbox execution failed").slice(-1200),
      result.timedOut ? "TIMEOUT" : "FAILED"
    );
  const value = JSON.parse(result.stdout || "{}");
  if (!value || typeof value !== "object")
    throw new Error("Invalid runner response");
  return value;
}
export async function previewTool(
  workspaceId: number,
  directory: string,
  user: Viewer
) {
  await authorizeAuthor(workspaceId, user);
  if (!/^tool-apps\/[\p{L}\p{N}_-][\p{L}\p{N}._-]{0,100}$/u.test(directory))
    throw new MarketError(400, "Expected tool-apps/<name>");
  const app = await prisma.tool_apps.upsert({
    where: { workspaceId_directory: { workspaceId, directory } },
    create: { workspaceId, directory, ownerId: user?.id },
    update: {},
  });
  return locked(app.id, "edit", async (row, tx) => {
    owner(row, user);
    const root = directoryFor(row.id);
    await fs.mkdir(root, { recursive: true });
    const stage = await fs.mkdtemp(path.join(root, "stage-"));
    try {
      const { digest, listing, styleNotice } = await prepareBuild(
        workspaceId,
        directory,
        row.id,
        stage
      );
      const dest = path.join(root, digest);
      // A completed immutable directory may already be serving a finishing call.
      try {
        await fs.rename(stage, dest);
      } catch (err) {
        if (
          !["ENOTEMPTY", "EEXIST"].includes(
            (err as NodeJS.ErrnoException).code || ""
          )
        )
          throw err;
      }
      const test = await execute(row, digest, { action: "test" });
      if (!Number.isInteger(test.passed) || test.passed < 1)
        throw new MarketError(422, test.error || "Package tests failed");
      await tx.tool_apps.update({
        where: { id: row.id },
        data: { preview: digest, draftListing: listing },
      });
      return {
        toolId: row.id,
        build: digest,
        passed: test.passed,
        ...(styleNotice && { styleNotice }),
        url: url(row.id) + "?preview=1",
      };
    } finally {
      await fs.rm(stage, { recursive: true, force: true });
    }
  }).finally(() => reclaim(app.id));
}
export async function publishTool(
  id: string,
  build: string,
  user: Viewer,
  workspaceId?: number
) {
  const app = await prisma.tool_apps.findUnique({ where: { id } });
  if (!app || (workspaceId !== undefined && workspaceId !== app.workspaceId))
    throw new MarketError(404, "Tool unavailable");
  await authorizeAuthor(app.workspaceId, user);
  const result = await locked(id, "edit", async (row, tx) => {
    owner(row, user);
    if (!row.preview || row.preview !== build)
      throw new MarketError(409, "预览已更新，请打开最新预览后发布。");
    if (row.published !== build) {
      const author = row.ownerId
        ? await tx.users.findUnique({
            where: { id: row.ownerId },
            select: { username: true },
          })
        : null;
      const listing = {
        ...(row.draftListing as Prisma.JsonObject),
        author: author?.username ?? null,
      };
      await tx.tool_apps.update({
        where: { id },
        data: { published: build, listing, publishedAt: new Date() },
      });
    }
    return { toolId: id, build, url: url(id) };
  });
  await reclaim(id);
  return result;
}
export async function withdrawTool(id: string, build: string, user: Viewer) {
  const app = await prisma.tool_apps.findUnique({ where: { id } });
  if (!app) throw new MarketError(404, "Tool unavailable");
  await authorizeAuthor(app.workspaceId, user);
  await locked(id, "edit", async (row, tx) => {
    owner(row, user);
    if (row.published !== build)
      throw new MarketError(409, "Published tool changed. Refresh first.");
    await tx.tool_apps.update({
      where: { id },
      data: { published: null, listing: Prisma.DbNull, publishedAt: null },
    });
  });
  await reclaim(id);
  return { toolId: id };
}
async function selected<T>(
  id: string,
  preview: boolean,
  user: Viewer,
  fn: (row: tool_apps, build: string) => Promise<T>
) {
  if (preview) {
    const row = await prisma.tool_apps.findUnique({ where: { id } });
    if (!row) throw new MarketError(404, "Preview unavailable");
    owner(row, user);
    await authorizeAuthor(row.workspaceId, user);
  }
  return locked(id, "run", async (row) => {
    const build = preview ? row.preview : row.published;
    if (!build) throw new MarketError(404, "Tool unavailable");
    return fn(row, build);
  });
}
export const openTool = (id: string, preview: boolean, user: Viewer) =>
  selected(id, preview, user, async (row, build) => ({
    ...JSON.parse(
      await fs.readFile(path.join(directoryFor(id), build, "view.json"), "utf8")
    ),
    build,
    published: preview ? row.published : undefined,
  }));
export function invokeTool(
  id: string,
  preview: boolean,
  user: Viewer,
  version: string,
  operation: string,
  input: unknown,
  files: unknown
) {
  return selected(id, preview, user, (row, build) => {
    if (build !== version)
      throw new MarketError(409, "工具已更新，请刷新页面。");
    return execute(row, build, { action: "invoke", operation, input, files });
  });
}
export const marketList = () =>
  prisma.tool_apps.findMany({
    where: { published: { not: null } },
    orderBy: { publishedAt: "desc" },
    select: { id: true, listing: true, publishedAt: true },
  });

export function myTools(user: Viewer) {
  const workspace =
    user && !["admin", "manager"].includes(user.role)
      ? {
          OR: [
            { workspace_users: { some: { user_id: user.id } } },
            { accessMode: "public_collaborative" },
          ],
        }
      : undefined;
  return prisma.tool_apps.findMany({
    where: { ownerId: user?.id ?? null, preview: { not: null }, workspace },
    select: { id: true, draftListing: true, preview: true, published: true },
    orderBy: { updatedAt: "desc" },
  });
}

// Aborted processes and deleted workspaces can leave unreferenced directories.
export async function sweepMarket() {
  const root = marketRoot();
  const dirs = await fs
    .readdir(root, { withFileTypes: true })
    .catch((err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") return [];
      throw err;
    });
  for (const dir of dirs) {
    if (
      !dir.isDirectory() ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(dir.name)
    )
      continue;
    await prisma.$transaction(async (tx) => {
      const [lock] = await tx.$queryRaw<
        Array<{ available: boolean }>
      >`SELECT pg_try_advisory_xact_lock(hashtextextended(${dir.name},0)) AND pg_try_advisory_xact_lock(hashtextextended(${dir.name},1)) AS available`;
      if (!lock?.available) return;
      const row = await tx.tool_apps.findUnique({ where: { id: dir.name } });
      if (row) {
        const abandoned =
          !row.preview &&
          !row.published &&
          Date.now() - row.updatedAt.getTime() > 24 * 60 * 60 * 1000;
        if (!abandoned) return collect(row);
        await tx.tool_apps.delete({ where: { id: row.id } });
      }
      await fs.rm(directoryFor(dir.name), { recursive: true, force: true });
    });
  }
}
