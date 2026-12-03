import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createPgliteTestDb } from "../helpers/pgliteTestDb.ts";
import { sandbox } from "../../services/sandbox/index.ts";
import { marketRoot } from "../../services/toolApps/build.ts";
import {
  previewTool,
  publishTool,
  withdrawTool,
  openTool,
  marketList,
  sweepMarket,
} from "../../services/toolApps/index.ts";

let database: Awaited<ReturnType<typeof createPgliteTestDb>>;
vi.mock("../../utils/prisma/index.ts", () => ({
  default: new Proxy(
    {},
    { get: (_target, key) => Reflect.get(database.prisma, key) }
  ),
}));
let root: string;
beforeAll(async () => {
  database = await createPgliteTestDb();
  root = await fs.mkdtemp(path.join(os.tmpdir(), "market-test-"));
  vi.stubEnv("STORAGE_DIR", root);
}, 30000);
afterAll(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await database?.close();
  if (root) await fs.rm(root, { recursive: true, force: true });
});
it("keeps one listing and only referenced builds across failed tests, stale publishes and withdrawal", async () => {
  const workspace = await database.prisma.workspaces.create({
    data: { name: "Market trial", slug: "market-trial" },
  });
  const directory = "tool-apps/compare";
  const draft = path.join(
    root,
    "anythingllm-fs",
    "workspaces",
    "workspace-" + workspace.id,
    directory
  );
  await fs.mkdir(draft, { recursive: true });
  const manifest = {
    formatVersion: 1,
    title: { zh: "对比", en: "Compare" },
    summary: { zh: "比较名单", en: "Compare lists" },
    icon: "icon.svg",
    ui: "App.tsx",
    operations: { compare: { runtime: "server-job", entry: "op.py#compare" } },
  };
  await fs.writeFile(
    path.join(draft, "App.tsx"),
    "export default function App(){return <p>Compare</p>}"
  );
  await fs.writeFile(
    path.join(draft, "icon.svg"),
    '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="16"/></svg>'
  );
  const save = () =>
    fs.writeFile(path.join(draft, "tool.json"), JSON.stringify(manifest));
  const runner = vi
    .spyOn(sandbox, "run")
    .mockResolvedValue({ ok: true, exitCode: 0, stdout: '{"passed":2}' });
  await save();
  const first = await previewTool(workspace.id, directory, null);
  expect(await marketList()).toHaveLength(0);
  await publishTool(first.toolId, first.build, null);
  manifest.title.en = "Updated";
  await save();
  runner.mockResolvedValueOnce({
    ok: true,
    exitCode: 0,
    stdout: '{"error":"case failed"}',
  });
  await expect(previewTool(workspace.id, directory, null)).rejects.toThrow(
    "case failed"
  );
  expect((await openTool(first.toolId, false, null)).build).toBe(first.build);
  const next = await previewTool(workspace.id, directory, null);
  expect(next.toolId).toBe(first.toolId);
  await expect(publishTool(first.toolId, first.build, null)).rejects.toThrow(
    "预览已更新"
  );
  await expect(
    openTool(first.toolId, true, { id: 100, role: "default" })
  ).rejects.toThrow(/author/);
  await publishTool(next.toolId, next.build, null);
  const listing = await marketList();
  expect(listing).toHaveLength(1);
  expect(listing[0].listing).toMatchObject({
    title: { en: "Updated" },
    icon: expect.stringMatching(/^data:image\/png;base64,/),
  });
  expect(await fs.readdir(path.join(marketRoot(), next.toolId))).toEqual([
    next.build,
  ]);
  await withdrawTool(next.toolId, next.build, null);
  await expect(openTool(next.toolId, false, null)).rejects.toThrow(
    /unavailable/
  );
  expect((await openTool(next.toolId, true, null)).build).toBe(next.build);
  await database.prisma.workspaces.delete({ where: { id: workspace.id } });
  await sweepMarket();
  expect(await fs.readdir(marketRoot())).toEqual([]);
}, 30000);
