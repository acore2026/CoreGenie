import { complete } from "./llm.ts";
import { serveBackend } from "./python.ts";
import express from "express";
import path from "node:path";
import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import db from "../../utils/prisma/index.ts";
import { AppError, root } from "./releases.ts";
import {
  sessionUser,
  find,
  handle,
  people,
  permission,
  upload,
} from "./common.ts";
import { serveAsset } from "./assets.ts";
import { sdk } from "./sdk.ts";
import { dataRequest } from "./data.ts";

const fileInfo = (f: { id: string; name: string; size: number }) => ({
  id: f.id,
  name: f.name,
  size: f.size,
  url: "/_cg/files/" + f.id,
});
export function mountRuntime(server: express.Express) {
  const runtime = express.Router();
  // The outer /run page owns the login. Uploaded content, including direct
  // HTML and SVG responses, must never run with the main origin's privileges.
  server.use("/api/app-runtime/:slug/:session", (req, res) => {
    res.set({
      "Content-Security-Policy":
        "sandbox allow-scripts allow-forms allow-modals allow-downloads allow-popups",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Access-Control-Allow-Origin": "null",
      "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-Requested-With",
      "Access-Control-Expose-Headers": "Content-Disposition",
      "Cache-Control": "private, no-store",
    });
    if (req.method === "OPTIONS") {
      res.sendStatus(204);
      return;
    }
    const { slug, session } = req.params;
    const userId = sessionUser(session, slug);
    if (userId === null) {
      res.status(401).json({ error: "应用会话已失效，请刷新页面。" });
      return;
    }
    res.locals.slug = slug;
    res.locals.appUserId = userId;
    runtime(req, res, () => res.sendStatus(404));
  });
  runtime.use("/_cg", express.json({ limit: "4mb" }));
  runtime.use((req, res, next) =>
    req.path.startsWith("/_cg/")
      ? next()
      : express.raw({ type: () => true, limit: "12mb" })(req, res, next)
  );
  runtime.use(
    handle(async (req, res) => {
      const slug: string = res.locals.slug;
      const app = await find(slug);
      if (!app) throw new AppError("应用不存在。", 404);
      const userId: number = res.locals.appUserId;
      const role = permission(app, userId);
      if (
        userId &&
        !(await db.users.count({ where: { id: userId, suspended: 0 } }))
      )
        throw new AppError("账号不可用。", 403);
      if (!role) throw new AppError("你没有该应用的访问权限。", 403);
      const route = req.method + " " + req.path;
      if (route === "GET /_cg/sdk.js") {
        res.type("js").send(sdk);
        return;
      }
      if (route === "GET /_cg/user") {
        const u = userId
          ? await db.users.findUnique({
              where: { id: userId },
              select: { displayName: true, username: true },
            })
          : null;
        return {
          id: userId,
          role,
          name: u?.displayName || u?.username || "本机用户",
        };
      }
      if (route === "GET /_cg/members") return people(app);
      if (route === "GET /_cg/revision") return app.revision;
      if (route === "POST /_cg/data")
        return dataRequest(slug, userId, role, req.body);
      if (route === "GET /_cg/files")
        return (await db.app_files.findMany({ where: { slug } })).map(fileInfo);
      if (route === "POST /_cg/files" || route === "POST /_cg/remove-file") {
        if (role === "viewer") throw new AppError("你只有查看权限。", 403);
        if (req.path.endsWith("remove-file")) {
          if (typeof req.body.id !== "string")
            throw new AppError("请选择文件。");
          await db.apps.update({
            where: { slug },
            data: {
              revision: { increment: 1 },
              files: { deleteMany: { id: req.body.id } },
            },
          });
          // Immutable bytes remain available for earlier snapshots.
          return true;
        }
        await upload(req, res);
        if (!req.file) throw new AppError("请选择文件。");
        const id = randomUUID();
        await fs.mkdir(root("files", slug), { recursive: true });
        await fs.writeFile(root("files", slug, id), req.file.buffer);
        const [, file] = await db.$transaction([
          db.apps.update({
            where: { slug },
            data: { revision: { increment: 1 } },
          }),
          db.app_files.create({
            data: {
              slug,
              id,
              size: req.file.size,
              name: Buffer.from(req.file.originalname, "latin1").toString(
                "utf8"
              ),
            },
          }),
        ]);
        return fileInfo(file);
      }
      if (route === "POST /_cg/llm") {
        const { build } = await db.app_releases.findUniqueOrThrow({
          where: { slug_version: { slug, version: app.current } },
        });
        if (!(await fs.stat(root("releases", build, ".llm")).catch(() => null)))
          throw new AppError(
            "请在 coregenie.json 中启用 llm，重新发布应用。",
            403
          );
        const result = await complete(build, req.body);
        return { text: result.choices[0].message.content };
      }
      if (req.path.startsWith("/_cg/files/")) {
        const file = await db.app_files.findFirstOrThrow({
          where: { slug, id: req.path.slice(11) },
        });
        res.type(path.extname(file.name) || "application/octet-stream");
        if (
          !/^(image\/(png|jpeg|webp|gif)|video\/|audio\/|application\/pdf)/.test(
            res.get("Content-Type") ?? ""
          )
        )
          res.attachment(file.name);
        res.sendFile(root("files", slug, file.id));
        return;
      }
      if (
        req.path.startsWith("/_cg/") ||
        !["GET", "HEAD", "POST"].includes(req.method)
      )
        throw new AppError("找不到资源。", 404);
      const current = await db.app_releases.findUniqueOrThrow({
        where: { slug_version: { slug, version: app.current } },
      });
      const directory = root("releases", current.build);
      const name =
        decodeURIComponent(req.path).replace(/^\/+/, "") || "index.html";
      if (name.split(/[\\/]/).some((part) => part.startsWith(".")))
        throw new AppError("路径无效。", 400);
      if (req.method !== "POST") {
        for (const candidate of [
          name,
          ...(name.startsWith("static/") ? [name.slice(7)] : []),
        ]) {
          const target = path.join(directory, candidate);
          if ((await fs.stat(target).catch(() => null))?.isFile()) {
            await serveAsset(target, req.baseUrl, res);
            return;
          }
        }
      }
      if (await serveBackend(current.build, req, res)) return;
      if (req.method === "GET" && !path.extname(name) && req.accepts("html"))
        await serveAsset(path.join(directory, "index.html"), req.baseUrl, res);
      else res.sendStatus(404);
    })
  );
}
