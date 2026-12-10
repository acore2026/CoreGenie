import fs from "node:fs/promises";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { createPgliteTestDb } from "../helpers/pgliteTestDb.ts";
import { ensurePersonalWorkspace } from "../../models/workspace/personal.ts";

let testDb: Awaited<ReturnType<typeof createPgliteTestDb>>;
vi.mock("../../utils/prisma/index.ts", () => ({
  default: new Proxy(
    {},
    { get: (_target, key) => Reflect.get(testDb.prisma, key) }
  ),
}));

beforeAll(async () => {
  testDb = await createPgliteTestDb();
}, 30_000);
beforeEach(() => testDb.truncateAll());
afterAll(async () => testDb?.close());

it("creates one private workspace per account, even when names match", async () => {
  const db = testDb.prisma;
  const [a, b] = await Promise.all(
    ["account-a", "account-b"].map((username) =>
      db.users.create({
        data: { username, password: "test", displayName: " 小明 " },
      })
    )
  );
  const [first, repeated, other] = await Promise.all([
    ensurePersonalWorkspace(a.id),
    ensurePersonalWorkspace(a.id),
    ensurePersonalWorkspace(b.id),
  ]);
  expect(first).toMatchObject({
    name: "小明的个人工作区",
    accessMode: "private",
  });
  expect(first).toEqual(repeated);
  expect(other?.id).not.toBe(first?.id);
  expect(other?.slug).not.toBe(first?.slug);
  expect(await db.workspaces.count()).toBe(2);
  expect(
    await db.workspace_users.findMany({
      where: { workspace_id: first!.id },
      select: { user_id: true },
    })
  ).toEqual([{ user_id: a.id }]);
  expect(
    await db.event_logs.count({ where: { event: "workspace_created" } })
  ).toBe(2);
  expect(await ensurePersonalWorkspace(999)).toBeNull();
});

it("backfills existing accounts and renames only default studios in place", async () => {
  const { db, prisma } = testDb;
  const [a, b, suspended] = await Promise.all([
    prisma.users.create({
      data: { username: "fallback-a", password: "test", displayName: " 小明 " },
    }),
    prisma.users.create({ data: { username: "fallback-b", password: "test" } }),
    prisma.users.create({
      data: { username: "suspended", password: "test", suspended: 1 },
    }),
  ]);
  const defaultStudio = await prisma.workspaces.create({
    data: {
      name: "个人工具创作",
      slug: "studio-existing",
      toolStudioOwnerKey: `user:${a.id}`,
      pinnedAgentId: 7,
    },
  });
  const customStudio = await prisma.workspaces.create({
    data: {
      name: "自定义",
      slug: "studio-custom",
      toolStudioOwnerKey: `user:${b.id}`,
      pinnedAgentId: 7,
    },
  });
  const normal = await prisma.workspaces.create({
    data: { name: "个人工具创作", slug: "normal" },
  });
  const thread = await prisma.workspace_threads.create({
    data: {
      name: "原有对话",
      slug: "saved-thread",
      workspace_id: defaultStudio.id,
      user_id: a.id,
    },
  });

  await db.exec(
    'ALTER TABLE "workspaces" DROP COLUMN "personalWorkspaceOwnerId"'
  );
  await db.exec(
    await fs.readFile(
      new URL(
        "../../prisma/migrations/20261210010000_personal_workspaces/migration.sql",
        import.meta.url
      ),
      "utf8"
    )
  );

  expect(
    await prisma.workspaces.findUnique({ where: { id: defaultStudio.id } })
  ).toMatchObject({
    name: "小明的个人工具创作",
    slug: defaultStudio.slug,
    pinnedAgentId: 7,
  });
  expect(
    await prisma.workspace_threads.findUnique({ where: { id: thread.id } })
  ).toMatchObject({
    workspace_id: defaultStudio.id,
    slug: thread.slug,
  });
  for (const saved of [customStudio, normal]) {
    expect(
      await prisma.workspaces.findUnique({ where: { id: saved.id } })
    ).toMatchObject({
      name: saved.name,
      slug: saved.slug,
    });
  }
  const personal = await prisma.workspaces.findMany({
    where: { personalWorkspaceOwnerId: { not: null } },
    orderBy: { personalWorkspaceOwnerId: "asc" },
  });
  expect(personal).toMatchObject([
    {
      name: "小明的个人工作区",
      accessMode: "private",
      personalWorkspaceOwnerId: a.id,
    },
    {
      name: "fallback-b的个人工作区",
      accessMode: "private",
      personalWorkspaceOwnerId: b.id,
    },
  ]);
  expect(
    await prisma.workspace_users.findMany({ orderBy: { user_id: "asc" } })
  ).toMatchObject([
    { workspace_id: personal[0].id, user_id: a.id },
    { workspace_id: personal[1].id, user_id: b.id },
  ]);
  expect(
    await prisma.workspaces.findUnique({
      where: { personalWorkspaceOwnerId: suspended.id },
    })
  ).toBeNull();
  await expect(
    prisma.workspaces.update({
      where: { id: personal[0].id },
      data: { accessMode: "public_collaborative" },
    })
  ).rejects.toThrow(/workspaces_personal_workspace_private/);
}, 30_000);
