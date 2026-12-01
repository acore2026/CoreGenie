import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "vitest";
import workspacecleanModule from "../../../agent-config/commands/workspace-clean.json" with { type: "json" };
import { createPgliteTestDb } from "../helpers/pgliteTestDb.ts";
import {
  seedBuiltinCommands,
  COMMAND_SEED_SETTING,
} from "../../agent-skills/commands.ts";

describe("bundled command initialization", () => {
  let testDb: Awaited<ReturnType<typeof import("../helpers/pgliteTestDb.ts").createPgliteTestDb>>;
  let prisma: typeof testDb.prisma;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    prisma = testDb.prisma;
  }, 30000);

  beforeEach(async () => {
    await testDb.truncateAll();
  });

  afterAll(async () => {
    await testDb?.close();
  });

  test("a new installation receives the canonical command once", async () => {
    await seedBuiltinCommands(prisma);
    await seedBuiltinCommands(prisma);
    const rows = await prisma.slash_command_presets.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject(workspacecleanModule);
    expect(
      (
        await prisma.system_settings.findUnique({
          where: { label: COMMAND_SEED_SETTING },
        })
      ).value
    ).toBe("complete");
  });

  test("an upgrade preserves the installation's customized command", async () => {
    await prisma.slash_command_presets.create({
      data: {
        uid: 0,
        command: "/workspace-clean",
        prompt: "custom prompt",
        description: "custom description",
      },
    });
    await seedBuiltinCommands(prisma);
    expect((await prisma.slash_command_presets.findMany())[0].prompt).toBe(
      "custom prompt"
    );
  });

  test("a deliberately deleted preset is not recreated on restart", async () => {
    await seedBuiltinCommands(prisma);
    await prisma.slash_command_presets.deleteMany();
    await seedBuiltinCommands(prisma);
    expect(await prisma.slash_command_presets.count()).toBe(0);
  });
});
