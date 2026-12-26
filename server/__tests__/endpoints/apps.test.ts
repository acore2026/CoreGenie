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
const { permission, find, issue, sessionUser, address } =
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
  vi.stubEnv("APPS_DOMAIN", undefined);
  vi.stubEnv("APPS_MAIN_URL", undefined);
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
    data: { id: 1, username: "owner", password: "test" },
  });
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
  it("serves the same path from either network without domain settings", async () => {
    const form = html("path-test");
    form.set(
      "file",
      new Blob([
        '<link rel="stylesheet" href="/style.css"><script src="/_cg/sdk.js"></script>',
      ]),
      "index.html"
    );
    expect((await (await request("/", form)).json()).url).toBe(
      "/run/path-test/"
    );
    for (const host of ["yellow.example:7555", "green.example"]) {
      expect(new URL(address("path-test"), "https://" + host).href).toBe(
        "https://" + host + "/run/path-test/"
      );
    }
    const { session } = await (await request("/path-test/open", {})).json();
    const base = url + "/api/app-runtime/path-test/" + session;
    const page = await fetch(base + "/");
    expect(page.status).toBe(200);
    expect(page.headers.get("content-security-policy")).toContain("sandbox");
    expect(page.headers.get("content-security-policy")).not.toContain(
      "allow-same-origin"
    );
    expect(page.headers.get("referrer-policy")).toBe("no-referrer");
    const markup = await page.text();
    expect(markup).toContain(
      "/api/app-runtime/path-test/" + session + "/style.css"
    );
    expect(markup).toContain(
      "/api/app-runtime/path-test/" + session + "/_cg/sdk.js"
    );
    expect((await fetch(base + "/_cg/sdk.js")).status).toBe(200);
    expect(
      (await fetch(base + "/_cg/user", { method: "OPTIONS" })).status
    ).toBe(204);
    expect((await fetch(base.replace("path-test", "other") + "/")).status).toBe(
      401
    );
    expect((await fetch(base.replace(session, "invalid") + "/")).status).toBe(
      401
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
    const session = issue("access", 2);
    expect(sessionUser(session, "other")).toBeNull();
    expect(sessionUser(session, "access")).toBe(2);
    expect(
      (await fetch(url + "/api/app-runtime/access/" + session + "/")).status
    ).toBe(403);
  });
  it("lets only the owner delete the reviewed app, removing all versions, backups and sessions", async () => {
    const slug = "disposable";
    await request("/", html(slug));
    const manage = async () => (await request("/disposable/manage")).json();
    const first = (await manage()).releases[0];
    await request("/disposable/invite", { username: "alex", role: "editor" });
    const endpoint = "/disposable/delete";
    expect((await request(endpoint, { build: first.build }, 2)).status).toBe(
      403
    );
    expect((await request(endpoint, {})).status).toBe(400);
    await request("/disposable/update", html(slug));
    expect((await request(endpoint, { build: first.build })).status).toBe(409);
    const { session } = await (await request("/disposable/open", {})).json();
    await dataRequest(slug, 1, "owner", { op: "set", key: "test", value: 1 });
    const form = new FormData();
    form.append("file", new Blob(["test"]), "sample.txt");
    const response = await fetch(
      url + "/api/app-runtime/" + slug + "/" + session + "/_cg/files",
      { method: "POST", body: form }
    );
    expect(response.status).toBe(200);
    await snapshot(slug);
    const { releases } = await manage();
    const paths = [
      root("files", slug),
      root("backups", slug),
      ...releases.map(({ build }: { build: string }) =>
        root("releases", build)
      ),
    ];
    for (const file of paths) await fs.access(file);
    const payload = { build: releases[0].build };
    expect(await (await request(endpoint, payload)).json()).toEqual({
      ok: true,
      cleaned: true,
    });
    expect(await find(slug)).toBeNull();
    for (const file of paths)
      await expect(fs.access(file)).rejects.toMatchObject({ code: "ENOENT" });
    expect(sessionUser(session, slug)).toBeNull();
    expect((await request("/", html(slug))).status).toBe(200);
    expect((await request(endpoint, payload)).status).toBe(409);
    expect(await manage()).toMatchObject({
      records: [],
      members: [{ id: 1, role: "owner" }],
      files: [],
      backups: [],
    });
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
