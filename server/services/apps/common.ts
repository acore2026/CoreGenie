import type { Request, Response, RequestHandler } from "express";
import { randomBytes } from "node:crypto";
import { ZodError } from "zod";
import multer from "multer";
import db from "../../utils/prisma/index.ts";
import { AppError } from "./storage.ts";

export const address = (slug: string) =>
  "/run/" + encodeURIComponent(slug) + "/";
export function handle(
  fn: (req: Request, res: Response) => Promise<unknown>
): RequestHandler {
  return (req, res) => {
    res.set("Cache-Control", "private, no-store");
    void fn(req, res)
      .then((value) => {
        if (value !== undefined && !res.headersSent) res.json(value);
      })
      .catch((e) => {
        if (res.headersSent) return;
        if (e instanceof AppError)
          return res.status(e.status).json({ error: e.message });
        if (e instanceof ZodError)
          return res
            .status(400)
            .json({ error: "请检查输入的名称、权限和数据格式。" });
        if (e instanceof multer.MulterError)
          return res
            .status(400)
            .json({ error: "请上传单个文件，大小不超过 100 MB。" });
        if (e.code === "P2002")
          return res
            .status(409)
            .json({ error: "这个地址已经有人用了，请换一个。" });
        if (e.code === "P2025")
          return res.status(404).json({ error: "找不到这条记录。" });
        console.error("Apps", e);
        res.status(500).json({ error: "应用服务暂时不可用，请稍后重试。" });
      });
  };
}
export function upload(req: Request, res: Response) {
  return new Promise<void>((resolve, reject) =>
    multer({ limits: { fileSize: 100 * 1024 * 1024 } }).single("file")(
      req,
      res,
      (e) => (e ? reject(e) : resolve())
    )
  );
}
export function find(slug: string) {
  return db.apps.findUnique({ where: { slug }, include: { members: true } });
}
type App = NonNullable<Awaited<ReturnType<typeof find>>>;
export function permission(app: App, userId: number) {
  if (userId === app.ownerId) return "owner";
  if (["preview", "private"].includes(app.visibility)) return null;
  return (
    app.members.find((m) => m.userId === userId)?.role ??
    (app.visibility === "all" ? "viewer" : null)
  );
}
export async function people(app: App) {
  const ids = [app.ownerId, ...app.members.map((m) => m.userId)];
  const users = await db.users.findMany({
    where: { id: { in: ids } },
    select: { id: true, username: true, displayName: true },
  });
  return ids.map((id) => {
    const u = users.find((u) => u.id === id);
    return {
      id,
      name: u?.displayName || u?.username || (id ? "已移除用户" : "本机用户"),
      role:
        id === app.ownerId
          ? "owner"
          : app.members.find((m) => m.userId === id)?.role,
    };
  });
}
export const secret = () => randomBytes(32).toString("hex");
// Short-lived access is scoped to the selected app, never the main site.
const sessions = new Map<
  string,
  { slug: string; userId: number; expires: number }
>();
export function issue(slug: string, userId: number) {
  const key = secret();
  sessions.set(key, { slug, userId, expires: Date.now() + 3600000 });
  return key;
}
export function sessionUser(key: string, slug: string) {
  const entry = sessions.get(key);
  return entry && entry.slug === slug && entry.expires > Date.now()
    ? entry.userId
    : null;
}
export function revokeAppSessions(slug: string) {
  for (const [key, entry] of sessions)
    if (entry.slug === slug) sessions.delete(key);
}
setInterval(() => {
  for (const [key, entry] of sessions)
    if (entry.expires <= Date.now()) sessions.delete(key);
}, 60000).unref();
