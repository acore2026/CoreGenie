import { afterAll, beforeAll, describe, it, expect, vi } from "vitest";
import express from "express";
import type { Server } from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import AdmZip from "adm-zip";
import { createPgliteTestDb } from "../helpers/pgliteTestDb.ts";

let database: Awaited<ReturnType<typeof createPgliteTestDb>>;
let server: Server, url: string, storage: string;
vi.mock("../../utils/prisma/index.ts", () => ({
  default: new Proxy(
    {},
    { get: (_, key) => Reflect.get(database.prisma, key) }
  ),
}));
vi.mock("../../utils/middleware/validatedRequest.ts", () => ({
  validatedRequest: ((req, res, next) => {
    res.locals.user = { id: Number(req.get("user") || 1) };
    next();
  }) as express.RequestHandler,
}));
const { appsEndpoints } = await import("../../endpoints/apps.ts");
const { mountRuntime } = await import("../../services/apps/runtime.ts");
const { dataRequest, snapshot, restore, maintainApps, backups } =
  await import("../../services/apps/data.ts");
const { permission, find, issue, consume, address } =
  await import("../../services/apps/common.ts");
const { release, root } = await import("../../services/apps/releases.ts");
function request(route: string, body?: unknown, id = 1) {
  const upload = body instanceof FormData;
  return fetch(url + "/apps" + route, {
    method: body ? "POST" : "GET",
    headers: {
      user: String(id),
      ...(upload ? {} : { "Content-Type": "application/json" }),
    },
    body: upload ? body : JSON.stringify(body),
  });
}
function html(slug: string) {
  const form = new FormData();
  form.append("slug", slug);
  form.append("title", "示例");
  form.append("visibility", "members");
  form.append("file", new Blob(["<h1>first</h1>"]), "index.html");
  return form;
}
beforeAll(async () => {
  database = await createPgliteTestDb();
  storage = await fs.mkdtemp(path.join(os.tmpdir(), "apps-"));
  vi.stubEnv("STORAGE_DIR", storage);
  vi.stubEnv("APPS_DOMAIN", "apps.example");
  vi.stubEnv("APPS_MAIN_URL", "https://main.example");
  const app = express();
  mountRuntime(app);
  app.use(express.json());
  appsEndpoints(app);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw Error("server unavailable");
  url = "http://127.0.0.1:" + addr.port;
  await database.prisma.users.create({
    data: { id: 2, username: "alex", password: "test" },
  });
}, 60000);
afterAll(async () => {
  server?.close();
  await database?.close();
  if (storage) await fs.rm(storage, { recursive: true, force: true });
  vi.unstubAllEnvs();
});
describe("hosted apps", () => {
  it("uses the configured public host and keeps loopback traffic local", () => {
    vi.stubEnv("APPS_LOCAL_PORT", "7555");
    expect(address("demo", "localhost")).toBe("http://demo.localhost:7555");
    expect(address("demo", "demo.localhost")).toBe(
      "http://demo.localhost:7555"
    );
    expect(address("demo", "unknown.example")).toBe(
      "https://demo.apps.example"
    );
  });
  it("filters private apps and applies changes to membership immediately", async () => {
    expect((await request("/", html("access"))).status).toBe(200);
    expect((await request("/access/open", {}, 2)).status).toBe(403);
    expect(
      (await request("/access/invite", { username: "alex", role: "editor" }))
        .status
    ).toBe(200);
    const app = await find("access");
    expect(
      (await (await request("/", undefined, 2)).json()).apps[0].visibility
    ).toBe("members");
    expect(permission(app!, 2)).toBe("editor");
    expect((await request("/access/open", {}, 2)).status).toBe(200);
    expect((await request("/access/manage", undefined, 2)).status).toBe(403);
    await request("/access/remove", { userId: 2 });
    expect((await request("/access/open", {}, 2)).status).toBe(403);
    expect((await (await request("/", undefined, 2)).json()).apps).toEqual([]);
    const ticket = issue("access", 2, true);
    expect(consume(ticket, "other", true)).toBeNull();
    expect(consume(ticket, "access", true)).toBe(2);
    expect(consume(ticket, "access", true)).toBeNull();
  });
  it("rejects stale writes and restores snapshots with fresh versions", async () => {
    await request("/", html("data"));
    const op = (body: object, role = "editor") =>
      dataRequest("data", 2, role, { collection: "topics", ...body });
    await expect(op({ op: "add", value: {} }, "viewer")).rejects.toMatchObject({
      status: 403,
    });
    const row = (await op({ op: "add", value: { progress: 2 } })) as {
      id: string;
      version: number;
    };
    const update = {
      op: "update",
      key: row.id,
      version: row.version,
      value: { progress: 4 },
    };
    const file = await snapshot("data");
    await op(update);
    await expect(op(update)).rejects.toMatchObject({ status: 409 });
    await restore("data", file);
    await expect(op(update)).rejects.toMatchObject({ status: 409 });
    expect(await op({ op: "list" })).toMatchObject([{ progress: 2 }]);
    await op({ op: "set", key: "a", value: false });
    expect(await op({ op: "get", key: "a" })).toBe(false);
  });
  it("keeps previews out of the catalog and cleans expired previews only", async () => {
    const form = html("temp");
    form.append("preview", "1");
    const { slug } = await (await request("/", form)).json();
    expect(
      (await (await request("/")).json()).apps.some(
        (a: { slug: string }) => a.slug === slug
      )
    ).toBe(false);
    await database.prisma.app_releases.updateMany({
      where: { slug },
      data: { createdAt: new Date(0) },
    });
    expect((await request("/" + slug + "/package", undefined, 2)).status).toBe(
      404
    );
    const promotion = new FormData();
    for (const [name, value] of Object.entries({
      title: "预览测试",
      slug: "promoted",
      visibility: "private",
      previewId: slug,
    }))
      promotion.set(name, value);
    expect((await request("/", promotion, 2)).status).toBe(404);
    expect((await request("/", promotion)).status).toBe(200);
    await request("/", html("permanent"));
    await maintainApps();
    expect(await find(slug)).toBeNull();
    expect(await backups("permanent")).toHaveLength(1);
  });
  it("keeps the last good build, supports nested ZIPs, scoped deployment and rollback", async () => {
    await request("/", html("build"));
    const invalid = new FormData();
    invalid.append("file", new Blob(["invalid"]), "a.zip");
    expect((await request("/build/update", invalid)).status).toBe(400);
    expect((await find("build"))?.current).toBe(1);
    const zip = new AdmZip();
    zip.addFile("dist/index.html", Buffer.from("second"));
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(zip.toBuffer())]), "dist.zip");
    const { token } = await (await request("/build/token", {})).json();
    const deploy = () =>
      fetch(url + "/apps/build/deploy", {
        method: "POST",
        headers: { authorization: "Bearer " + token },
        body: form,
      });
    expect((await deploy()).status).toBe(200);
    const second = await database.prisma.app_releases.findFirstOrThrow({
      where: { slug: "build", version: 2 },
    });
    expect(
      await fs.readFile(root("releases", second.build, "index.html"), "utf8")
    ).toBe("second");
    await request("/build/token", { revoke: true });
    expect((await deploy()).status).toBe(403);
    await request("/build/rollback", { version: 1 });
    expect((await find("build"))?.current).toBe(1);
    for (let i = 0; i < 9; i++)
      await release(
        "build",
        {
          size: 1,
          buffer: Buffer.from("x"),
          originalname: "x.html",
        } as Express.Multer.File,
        1
      );
    expect(
      await database.prisma.app_releases.count({ where: { slug: "build" } })
    ).toBe(10);
  });
});
