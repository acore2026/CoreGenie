import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import db from "../../utils/prisma/index.ts";
import { root, AppError } from "./storage.ts";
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
