import { readImport, startImport } from "../services/apps/imports.ts";
import { checkPython } from "../services/apps/python.ts";
import { debugWorkspace } from "../services/apps/debug.ts";
import fs from "node:fs/promises";
import { guide, example, modelExample } from "../services/apps/contract.ts";
import { packagePath, type Preparation } from "../services/apps/prepare.ts";
import { createHash, randomUUID } from "node:crypto";
import { Router, type Response } from "express";
import { z } from "zod";
import { validatedRequest } from "../utils/middleware/validatedRequest.ts";
import db from "../utils/prisma/index.ts";
import {
  AppError,
  deleteApp,
  release,
  validSlug,
} from "../services/apps/releases.ts";
import {
  address,
  find,
  handle,
  issue,
  people,
  permission,
  secret,
  upload,
} from "../services/apps/common.ts";
import { backups, restore, snapshot } from "../services/apps/data.ts";

const user = (res: Response): number => res.locals.user?.id ?? 0;
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const settings = z.object({
  title: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).default(""),
  visibility: z.enum(["all", "members", "private"]),
});
async function previewPackage(id: unknown, ownerId: number) {
  const slug = z
    .string()
    .regex(/^preview-[a-f0-9-]+$/)
    .parse(id);
  const app = await db.apps.findFirst({
    where: { slug, visibility: "preview", ownerId },
    include: { releases: true },
  });
  if (!app?.releases[0]) throw new AppError("预览已失效，请重新导入。", 404);
  const buffer = await fs.readFile(packagePath(app.releases[0].build));
  return {
    buffer,
    size: buffer.length,
    originalname: "project.zip",
  } as Express.Multer.File;
}
export function appsEndpoints(api: Router) {
  const router = Router();
  api.use("/apps", router);
  // Deployment keys authorize only replacement of one app's validated bundle.
  router.post(
    "/:slug/deploy",
    handle(async (req, res) => {
      const slug = String(req.params.slug);
      const app = await find(slug);
      if (
        !app?.deployHash ||
        hash(req.get("authorization") ?? "") !== app.deployHash
      )
        throw new AppError("发布凭据无效。", 403);
      const url = address(slug);
      await upload(req, res);
      return { url, version: await release(slug, req.file, app.ownerId) };
    })
  );
  router.use(validatedRequest);
  router.post(
    "/check-python",
    handle(async () => ({ message: await checkPython() }))
  );
  router.get(
    "/guide",
    handle(async () => guide())
  );
  router.get(
    "/example",
    handle(async (req, res) => {
      if (req.query.llm === "1") {
        res.attachment("llm.zip").send(await modelExample());
        return;
      }
      const legacy = req.query.legacy === "1";
      res
        .attachment(legacy ? "windows-ppt.zip" : "ppt.zip")
        .send(await example(legacy));
    })
  );
  router.post(
    "/imports",
    handle(async (req, res) => {
      await upload(req, res);
      const owner = user(res);
      const target = req.body.target || undefined;
      if (
        target &&
        (typeof target !== "string" ||
          !validSlug(target) ||
          (await find(target))?.ownerId !== owner)
      )
        throw new AppError("只有应用所有者可以更新应用。", 403);
      const { id } = await startImport(
        owner,
        req.file,
        {
          ai: req.body.ai === "1",
          idea: req.body.idea
            ? z.string().trim().min(1).max(4000).parse(req.body.idea)
            : undefined,
        },
        target
      );
      res.status(202);
      return { id };
    })
  );
  router.get(
    "/imports/:id([a-f0-9-]{36})",
    handle(async (req, res) => readImport(String(req.params.id), user(res)))
  );
  router.post(
    "/imports/:id/debug",
    handle(async (req, res) => {
      const job = await readImport(String(req.params.id), user(res));
      return debugWorkspace(
        job,
        async () => (await previewPackage(job.preview?.slug, job.owner)).buffer
      );
    })
  );
  router.get(
    "/:slug/package",
    handle(async (req, res) => {
      const file = await previewPackage(req.params.slug, user(res));
      res.attachment("project.zip").send(file.buffer);
    })
  );
  router.get(
    "/",
    handle(async (_req, res) => {
      const id = user(res);
      const rows = await db.apps.findMany({
        where: {
          visibility: { not: "preview" },
          OR: [
            { ownerId: id },
            { visibility: "all" },
            { visibility: "members", members: { some: { userId: id } } },
          ],
        },
        include: { members: true },
        orderBy: { title: "asc" },
      });
      const authors = await db.users.findMany({
        where: { id: { in: rows.map((a) => a.ownerId) } },
        select: { id: true, username: true, displayName: true },
      });
      return {
        apps: rows.map((app) => {
          const { slug, title, description, visibility, visits, current } = app;
          const u = authors.find((a) => a.id === app.ownerId);
          return {
            slug,
            title,
            description,
            visibility,
            visits,
            current,
            owner: u?.displayName || u?.username || "本机用户",
            role: permission(app, id),
            shared: app.members.some((m) => m.userId === id),
            url: address(slug),
          };
        }),
      };
    })
  );
  router.post(
    "/",
    handle(async (req, res) => {
      await upload(req, res);
      const preview = req.body.preview === "1";
      const slug = preview
        ? "preview-" + randomUUID()
        : String(req.body.slug || "");
      if (!preview && !validSlug(slug))
        throw new AppError(
          "地址请用 1 至 40 个小写字母、数字或中划线，首尾不能是中划线。"
        );
      const url = address(slug);
      const info = preview
        ? { title: "预览", description: "", visibility: "preview" }
        : settings.parse(req.body);
      const options: Preparation = {
        preview,
        ai: preview && req.body.ai === "1",
        idea:
          preview && req.body.idea
            ? z.string().trim().min(1).max(4000).parse(req.body.idea)
            : undefined,
      };
      const file =
        !preview && req.body.previewId
          ? await previewPackage(req.body.previewId, user(res))
          : req.file;
      const version = await release(slug, file, user(res), info, options);
      return { slug, url, version, report: options.report };
    })
  );
  router.post(
    "/:slug/open",
    handle(async (req, res) => {
      const slug = String(req.params.slug);
      const app = await find(slug);
      if (!app || !permission(app, user(res)))
        throw new AppError("应用不存在或你没有访问权限。", 403);
      await db.apps.update({
        where: { slug },
        data: { visits: { increment: 1 } },
      });
      return { session: issue(slug, user(res)), title: app.title };
    })
  );
  router.all(
    "/:slug/:action",
    handle(async (req, res) => {
      const slug = String(req.params.slug);
      const app = await find(slug);
      if (!app || app.ownerId !== user(res) || app.visibility === "preview")
        throw new AppError("只有应用所有者可以管理应用。", 403);
      const action = req.method + " " + req.params.action;
      switch (action) {
        case "GET manage":
          return {
            members: await people(app),
            releases: await db.app_releases.findMany({
              where: { slug },
              orderBy: { version: "desc" },
            }),
            records: await db.app_data.findMany({ where: { slug } }),
            files: await db.app_files.findMany({ where: { slug } }),
            backups: await backups(slug),
            hasToken: Boolean(app.deployHash),
          };
        case "POST delete": {
          const build = z.string().uuid().parse(req.body?.build);
          const cleaned = await deleteApp(slug, user(res), build);
          return { ok: true, cleaned };
        }
        case "POST update": {
          await upload(req, res);
          const file = req.body.previewId
            ? await previewPackage(req.body.previewId, user(res))
            : req.file;
          return { version: await release(slug, file, user(res)) };
        }
        case "POST settings": {
          const data = settings.parse(req.body);
          await db.apps.update({ where: { slug }, data });
          break;
        }
        case "POST token": {
          const token = req.body.revoke ? "" : secret();
          await db.apps.update({
            where: { slug },
            data: { deployHash: token ? hash("Bearer " + token) : null },
          });
          return { token };
        }
        case "POST rollback": {
          const version = z.number().int().parse(req.body.version);
          await db.$transaction(async (tx) => {
            await tx.apps.update({
              where: { slug },
              data: { current: version },
            });
            await tx.app_releases.findUniqueOrThrow({
              where: { slug_version: { slug, version } },
            });
          });
          break;
        }
        case "POST invite": {
          const role = z.enum(["viewer", "editor"]).parse(req.body.role);
          const member = await db.users.findFirst({
            where: {
              username: z.string().trim().min(1).parse(req.body.username),
              suspended: 0,
            },
          });
          if (!member || member.id === app.ownerId)
            throw new AppError("请输入其他已注册用户的用户名。");
          const userId = member.id;
          await db.app_members.upsert({
            where: { slug_userId: { slug, userId } },
            create: { slug, userId, role },
            update: { role },
          });
          break;
        }
        case "POST remove": {
          await db.app_members.deleteMany({
            where: { slug, userId: z.number().int().parse(req.body.userId) },
          });
          break;
        }
        case "POST backup":
          await snapshot(slug);
          break;
        case "POST restore":
          await restore(slug, String(req.body.file));
          break;
        default:
          throw new AppError("操作不存在。", 404);
      }
      return { ok: true };
    })
  );
}
