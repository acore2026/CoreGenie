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
  myTools,
  sweepMarket,
} from "../../services/toolApps/index.ts";

import { openPersonalToolStudio } from "../../services/toolApps/studio.ts";
import { resolveAgent } from "../../resources/agents.ts";

let database: Awaited<ReturnType<typeof createPgliteTestDb>>;
vi.mock("../../utils/prisma/index.ts", () => ({
  default: new Proxy(
    {},
    { get: (_target, key) => Reflect.get(database.prisma, key) }
  ),
}));
it("opens one private studio per account with its own membership, independent of names and other accounts", async () => {
  const db = database.prisma;
  const [a, b] = await Promise.all(
    ["studio-a", "studio-b"].map((username) =>
      db.users.create({ data: { username, password: "test", displayName: "同名用户" } })
    )
  );
  const normal = await db.workspaces.create({
    data: { name: "个人工具创作", slug: "same-name" },
  });
  const builder = await db.predefined_agents.create({
    data: { name: "工具应用构建助手", systemPrompt: "builder" },
  });
  const [first, again, other] = await Promise.all([
    openPersonalToolStudio(a.id),
    openPersonalToolStudio(a.id),
    openPersonalToolStudio(b.id),
  ]);
  expect(first).toEqual(again);
  expect(first).toMatchObject({
    name: "同名用户的个人工具创作",
    accessMode: "private",
    pinnedAgentId: builder.id,
  });
  expect(new Set([normal.id, first.id, other.id]).size).toBe(3);
  expect(
    await db.workspace_users.findMany({
      where: { workspace_id: first.id },
      select: { user_id: true },
    })
  ).toEqual([{ user_id: a.id }]);
  await db.workspaces.update({
    where: { id: first.id },
    data: { name: "个人工具创作" },
  });
  expect(await openPersonalToolStudio(a.id)).toEqual(first);
  await db.workspaces.update({
    where: { id: first.id },
    data: { name: "重命名" },
  });
  expect((await openPersonalToolStudio(a.id)).id).toBe(first.id);
  const single = await openPersonalToolStudio(null);
  expect(single.id).not.toBe(first.id);
  expect(await openPersonalToolStudio(null)).toEqual(single);
  await db.predefined_agents.create({
    data: { name: "另一助手", systemPrompt: "other", isBuiltinDefault: true },
  });
  await db.predefined_agents.update({
    where: { id: builder.id },
    data: { enabled: false },
  });
  await expect(openPersonalToolStudio(a.id)).rejects.toMatchObject({
    status: 503,
  });
  expect(await resolveAgent(builder.id, true)).toBeNull();
  expect(
    await db.workspaces.count({ where: { toolStudioOwnerKey: { not: null } } })
  ).toBe(3);
}, 30000);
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
  expect(await myTools(null)).toMatchObject([
    { id: next.toolId, preview: next.build, published: first.build },
  ]);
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

it("delivers a companion stylesheet for legacy tools and preserves explicit CSS imports", async () => {
  const workspace = await database.prisma.workspaces.create({
    data: { name: "Stylesheet test", slug: "stylesheet-test" },
  });
  const directory = "tool-apps/calculator";
  const draft = path.join(
    root,
    "anythingllm-fs",
    "workspaces",
    "workspace-" + workspace.id,
    directory
  );
  const ui = path.join(draft, "ui");
  await fs.mkdir(ui, { recursive: true });
  await fs.writeFile(
    path.join(draft, "tool.json"),
    JSON.stringify({
      formatVersion: 1,
      title: { zh: "计算器", en: "Calculator" },
      summary: { zh: "样式测试", en: "Style test" },
      ui: "ui/Calculator.tsx",
      operations: { calculate: { runtime: "server-job" } },
    })
  );
  const component =
    'export default function App(){return <div className="keys"/>}';
  const entry = path.join(ui, "Calculator.tsx");
  await fs.writeFile(entry, component);
  vi.spyOn(sandbox, "run").mockResolvedValue({
    ok: true,
    exitCode: 0,
    stdout: '{"passed":1}',
  });
  const preview = () => previewTool(workspace.id, directory, null);
  const plain = await preview();
  expect(plain.styleNotice).toBeUndefined();
  expect((await openTool(plain.toolId, true, null)).css).toBe("");

  await fs.writeFile(path.join(ui, "layout.css"), ".keys { display: grid; }");
  const orphan = await preview();
  expect(orphan.styleNotice).toContain("ui/layout.css");
  await fs.writeFile(
    path.join(ui, "Calculator.css"),
    '@import "./layout.css";'
  );
  const legacy = await preview();
  expect(legacy.styleNotice).toContain('import "./Calculator.css"');
  expect((await openTool(legacy.toolId, true, null)).css).toContain(
    "display:grid"
  );
  expect(await fs.readFile(entry, "utf8")).toBe(component);
  await publishTool(legacy.toolId, legacy.build, null);
  expect((await openTool(legacy.toolId, false, null)).css).toContain(
    "display:grid"
  );

  await fs.writeFile(path.join(ui, "theme.ts"), 'import "./active.css";');
  await fs.writeFile(path.join(ui, "active.css"), ".keys { display: flex; }");
  await fs.writeFile(entry, 'import "./theme";\n' + component);
  const explicit = await preview();
  expect(explicit.styleNotice).toBeUndefined();
  const { css } = await openTool(explicit.toolId, true, null);
  expect(css).toContain("display:flex");
  expect(css).not.toContain("display:grid");
});
