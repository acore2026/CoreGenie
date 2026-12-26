import { it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import express, {
  type Request,
  type Response as ExpressResponse,
  type NextFunction,
} from "express";
import { type Server } from "node:http";
import { once } from "node:events";
import {
  type InsightFeed,
  type InsightsPage,
  type InsightNote,
} from "@coregenie/contracts/insights";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createPgliteTestDb } from "../helpers/pgliteTestDb.ts";
import {
  fromModel,
  candidates,
  generate,
} from "../../services/insights/collect.ts";
import {
  syncAllowed,
  saveFeed,
  readFeed,
  pullFeed,
  beijingDate,
} from "../../services/insights/store.ts";

let db: Awaited<ReturnType<typeof createPgliteTestDb>>;
vi.mock("../../utils/prisma/index.ts", () => ({
  default: new Proxy({}, { get: (_, k) => Reflect.get(db.prisma, k) }),
}));
vi.mock("../../utils/http/index.ts", () => ({
  reqBody: (req: Request) => req.body,
}));
vi.mock("../../utils/middleware/validatedRequest.ts", () => ({
  validatedRequest: (
    req: Request,
    res: ExpressResponse,
    next: NextFunction
  ) => {
    res.locals.multiUserMode = true;
    if (req.header("test-user"))
      res.locals.user = { id: Number(req.header("test-user")) };
    next();
  },
}));
const { insightEndpoints } = await import("../../endpoints/insights.ts");
const token = "x".repeat(40);
let dir: string;
const fields = {
  title: "新终端远程协作",
  summary: "眼镜通过移动网络传回实时视频，帮助维修人员远程完成诊断。",
  focus: "算网协同",
  category: "devices" as const,
  insight: "在同一场景中可比较云端和边缘推理的任务耗时。",
  perspectives: {
    research: "比较两种部署方式",
    prototype: "测量接入时延",
    standards: "检查现有接口",
    ecosystem: "找合作方试点",
  },
};
const entry = {
  date: "2026-12-22",
  source: "C114",
  url: "https://www.c114.com.cn/a.html",
  body: "sample",
  title: "test",
};
const snapshot: InsightFeed = {
  version: 1,
  publishedAt: "2026-12-26T01:00:00.000Z",
  articles: [{ ...entry, ...fields }],
  sources: [],
};
let server: Server;
async function call<T = unknown>(
  route: string,
  userId: number | null,
  body: Record<string, unknown> = {},
  params: { id?: number } = {}
) {
  const [method, pathname] = route.split(" ");
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Missing test port");
  const url = new URL(
    pathname.replace(":id", String(params.id)),
    "http://127.0.0.1:" + address.port
  );
  if (method === "get" && body.url)
    url.searchParams.set("url", String(body.url));
  const res = await fetch(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
      "test-user": userId ? String(userId) : "",
    },
    body: method === "get" ? undefined : JSON.stringify(body),
  });
  return (res.ok ? await res.json() : res.status) as T;
}
beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "insights-"));
  vi.stubEnv("STORAGE_DIR", dir);
  vi.stubEnv("INSIGHTS_SYNC_TOKEN", token);
  db = await createPgliteTestDb();
  await db.prisma.users.createMany({
    data: [1, 2].map((id) => ({
      id,
      password: "unused",
      username: "User" + id,
    })),
  });
  await saveFeed(snapshot);
  const app = express();
  app.use(express.json());
  insightEndpoints(app);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
});
afterEach(() => {
  vi.unstubAllGlobals();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  server?.close();
  await db?.close();
  await fs.rm(dir, { recursive: true, force: true });
});
it("only publishes model results for a known candidate and never trusts supplied links or dates", () => {
  const out = fromModel(
    JSON.stringify({
      articles: [{ ...fields, index: 0, url: "https://wrong.example/" }],
    }),
    [entry]
  );
  expect(out[0].url).toBe(entry.url);
  expect(() =>
    fromModel(JSON.stringify({ articles: [{ ...fields, index: 5 }] }), [entry])
  ).toThrow();
  expect(beijingDate(new Date("2026-12-25T16:00:00Z"))).toBe("2026-12-26");
  const site = {
    name: "C114",
    url: "https://www.c114.com.cn",
    links: "a",
    body: "p",
  };
  expect(
    candidates(
      site,
      '<a href="//other.com">无关新闻外部地址</a><a href="/a.html">新的终端发布活动</a>'
    )
  ).toHaveLength(1);
});
it("keeps preferences private and lets readers remove only their own notes", async () => {
  vi.stubEnv("INSIGHTS_MODE", "blue");
  const preferences = {
    enabled: true,
    category: "devices" as const,
    period: "month",
    role: "prototype",
  };
  expect(await call("put /insights/subscription", 1, preferences)).toEqual(
    preferences
  );
  expect((await call<InsightsPage>("get /insights", 1)).subscription).toEqual(
    preferences
  );
  expect(
    (await call<InsightsPage>("get /insights", 2)).subscription
  ).toBeNull();
  expect(await call("get /insights", null)).toBe(401);
  const note = { url: entry.url, section: "summary", text: "请查阅实测结果" };
  expect(await call("post /insights/notes", 1, { ...note, url: "wrong" })).toBe(
    404
  );
  const { id } = await call<{ id: number }>("post /insights/notes", 1, note);
  expect(
    (await call<InsightNote[]>("get /insights/notes", 2, { url: entry.url }))[0]
  ).toMatchObject({ own: false, author: "User1" });
  expect(await call("delete /insights/notes/:id", 2, {}, { id })).toBe(404);
  expect((await call<InsightsPage>("get /insights", 1)).counts[entry.url]).toBe(
    1
  );
  const exported = await call<InsightFeed>("get /insights/export", null);
  expect(Object.keys(exported).sort()).toEqual([
    "articles",
    "publishedAt",
    "sources",
    "version",
  ]);
  expect(JSON.stringify(exported)).not.toContain(note.text);
  expect(await call("delete /insights/notes/:id", 1, {}, { id })).toEqual({
    removed: true,
  });
});
it("prevents role reversal and keeps the last good local feed on failed or stale pulls", async () => {
  vi.stubEnv("INSIGHTS_MODE", "blue");
  expect(syncAllowed("Bearer " + token)).toBe(true);
  expect(syncAllowed("Bearer wrong")).toBe(false);
  await expect(pullFeed()).rejects.toThrow();
  vi.stubEnv("INSIGHTS_MODE", "green");
  vi.stubEnv("INSIGHTS_BLUE_URL", "https://blue.example");
  expect(syncAllowed("Bearer " + token)).toBe(false);
  await expect(generate()).rejects.toThrow();
  const get = vi.fn();
  vi.stubGlobal("fetch", get);
  get.mockResolvedValueOnce(Response.json({ version: 2 }));
  await expect(pullFeed()).rejects.toThrow();
  get.mockResolvedValueOnce(
    Response.json({ ...snapshot, publishedAt: "2026-12-25T10:00:00.000Z" })
  );
  await pullFeed();
  expect((await readFeed())?.publishedAt).toBe(snapshot.publishedAt);
  const fresh = "2026-12-27T10:00:00.000Z";
  get.mockResolvedValueOnce(
    Response.json({
      ...snapshot,
      publishedAt: fresh,
      notes: [{ text: "private" }],
    })
  );
  await pullFeed();
  expect((await readFeed())?.publishedAt).toBe(fresh);
  expect(await readFeed()).not.toHaveProperty("notes");
  expect(get.mock.calls[0][0].href).toBe(
    "https://blue.example/api/insights/export"
  );
});
