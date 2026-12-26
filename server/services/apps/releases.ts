import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import db from "../../utils/prisma/index.ts";
import { root, AppError } from "./storage.ts";
import { revokeAppSessions } from "./common.ts";
export { root, AppError } from "./storage.ts";
import { prepare, removeBuild, type Preparation } from "./prepare.ts";
export function validSlug(slug: string) {
  return (
    /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(slug) &&
    !slug.startsWith("preview-")
  );
}

export async function release(
  slug: string,
  file: Express.Multer.File | undefined,
  ownerId: number,
  create?: { title: string; description: string; visibility: string },
  options: Preparation = {}
) {
  if (!file?.size && !options.idea) throw new AppError("请选择非空文件。");
  const build = randomUUID();
  const filename = file
    ? Buffer.from(file.originalname, "latin1").toString("utf8")
    : "project.zip";
  try {
    await prepare(build, file, options);
    const result = await db.$transaction(async (tx) => {
      if (create) {
        await tx.apps.create({
          data: { slug, ...create, ownerId, current: 1 },
        });
      } else {
        // Serialize publishers, including a publisher racing with a rollback.
        await tx.$queryRaw`SELECT slug FROM apps WHERE slug = ${slug} FOR UPDATE`;
      }
      const versions = await tx.app_releases.findMany({
        where: { slug },
        orderBy: { version: "desc" },
      });
      const version = (versions[0]?.version ?? 0) + 1;
      await tx.app_releases.create({
        data: { slug, build, filename, version },
      });
      await tx.apps.update({ where: { slug }, data: { current: version } });
      const expired = versions.slice(9);
      if (expired.length)
        await tx.app_releases.deleteMany({
          where: { slug, version: { in: expired.map((v) => v.version) } },
        });
      return { version, expired };
    });
    for (const old of result.expired)
      await removeBuild(old.build).catch(console.error);
    return result.version;
  } catch (e) {
    await removeBuild(build);
    throw e;
  }
}

export async function deleteApp(
  slug: string,
  ownerId: number,
  latestBuild: string
) {
  if (!validSlug(slug)) throw new AppError("应用地址无效。");
  const moved: { from: string; to: string }[] = [];
  const versions = await db
    .$transaction(async (tx) => {
      await tx.$queryRaw`SELECT slug FROM apps WHERE slug = ${slug} FOR UPDATE`;
      const app = await tx.apps.findUnique({
        where: { slug },
        include: {
          releases: { orderBy: { version: "desc" }, select: { build: true } },
        },
      });
      if (!app || app.ownerId !== ownerId || app.visibility === "preview")
        throw new AppError("只有应用所有者可以删除应用。", 403);
      if (app.releases[0]?.build !== latestBuild)
        throw new AppError("应用已更新，请重新打开管理页面后再删除。", 409);
      // Move slug-based folders aside before another application can reuse the URL.
      for (const kind of ["files", "backups"]) {
        const from = root(kind, slug),
          to = root(kind, ".deleted-" + randomUUID());
        try {
          await fs.rename(from, to);
          moved.push({ from, to });
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
        }
      }
      await tx.apps.delete({ where: { slug } });
      return app.releases;
    })
    .catch(async (error) => {
      for (const { from, to } of moved) await fs.rename(to, from);
      throw error;
    });
  revokeAppSessions(slug);
  const results = await Promise.allSettled([
    ...versions.map(({ build }) => removeBuild(build)),
    ...moved.map(({ to }) => fs.rm(to, { recursive: true, force: true })),
  ]);
  for (const result of results)
    if (result.status === "rejected")
      console.error("App file cleanup", slug, result.reason);
  return results.every((result) => result.status === "fulfilled");
}

export async function cleanupPreviews() {
  const stale = await db.apps.findMany({
    where: {
      visibility: "preview",
      releases: {
        every: { createdAt: { lt: new Date(Date.now() - 86400000) } },
      },
    },
    include: { releases: true },
  });
  for (const app of stale) {
    await db.apps.delete({ where: { slug: app.slug } });
    for (const r of app.releases) await removeBuild(r.build);
    await fs.rm(root("files", app.slug), { recursive: true, force: true });
  }
}
