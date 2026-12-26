import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import * as predefinedAgentSkillModule from "../../models/predefinedAgentSkill.ts";
import * as packageModule from "../../agent-skills/package.ts";
import fs from "fs/promises";
import path from "path";
import os from "os";
import crypto from "crypto";
const { createPgliteTestDb } = await import("../helpers/pgliteTestDb.ts");
let testDb: Awaited<ReturnType<typeof import("../helpers/pgliteTestDb.ts").createPgliteTestDb>>;
let mockPrisma: typeof testDb.prisma;
vi.mock("../../utils/prisma/index.ts", () => ({
  __esModule: true,
  default: new Proxy(
    {},
    { get: (_target, key) => (key === "__esModule" ? false : mockPrisma[key]) }
  ),
}));
const { seedRepositoryConfig, SEED_SETTING, CONFIG_ROOT } =
  await import("../../agent-skills/seed.ts");
const { ConfigFiles } = await import("../../config-sync/files.ts");
const { ConfigDatabase } = await import("../../config-sync/database.ts");
const { hash } = await import("../../config-sync/engine.ts");

describe("single-source repository seeds", () => {
  let root: string, previousStorage: string | undefined, previousSync: string | undefined;
  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    mockPrisma = testDb.prisma;
  }, 30000);
  afterAll(async () => {
    await testDb?.close();
  });
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "agent-seed-test-"));
    previousStorage = process.env.STORAGE_DIR;
    previousSync = process.env.AGENT_CONFIG_SYNC_ENABLED;
    process.env.STORAGE_DIR = path.join(root, "storage");
    delete process.env.AGENT_CONFIG_SYNC_ENABLED;
    await testDb.truncateAll();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    if (previousStorage === undefined) delete process.env.STORAGE_DIR;
    else process.env.STORAGE_DIR = previousStorage;
    if (previousSync === undefined)
      delete process.env.AGENT_CONFIG_SYNC_ENABLED;
    else process.env.AGENT_CONFIG_SYNC_ENABLED = previousSync;
    await fs.rm(root, { recursive: true, force: true });
  });

  it("seeds exactly the canonical prompts, settings, bindings and complete packages", async () => {
    expect(SEED_SETTING).toBe("agent_config_seed_v34");
    await seedRepositoryConfig();
    expect(await mockPrisma.predefined_agents.count()).toBe(13);
    expect(await mockPrisma.predefined_agent_skills.count()).toBe(13);
    const disk = await new ConfigFiles(CONFIG_ROOT).list();
    expect(disk["agents/3gpp-general"].value.runtimeConfig.visionModel).toBe(
      "qwen3.7-plus"
    );
    const database = await new ConfigDatabase(mockPrisma).list(
      { entries: {}, keys: {} },
      disk
    );
    expect(Object.keys(database).sort()).toEqual(Object.keys(disk).sort());
    for (const key of Object.keys(disk)) {
      expect(disk[key].error).toBeUndefined();
      expect(hash(database[key].value)).toBe(hash(disk[key].value));
    }
    const insights = database["agents/device-service-insights"].value;
    expect(insights).toMatchObject({
      name: "新终端与新业务洞察",
      enabled: true,
      skills: ["device-service-insights"],
      quickTasks: ["device-service-insights"],
      tools: expect.arrayContaining([
        "skill.activate", "skill.read_resource", "python", "web.search", "web.fetch",
        "filesystem.list", "filesystem.write", "filesystem.read",
      ]),
    });
    const directory = await fs.readFile(
      path.join(CONFIG_ROOT, "skills/device-service-insights/references/sources.md"),
      "utf8"
    );
    for (const source of [
      "www.lightreading.com", "www.c114.com.cn", "newsletter.semianalysis.com",
      "www.jiqizhixin.com", "www.cctime.com", "human five", "量子位", "雷科技",
      "weixin.sogou.com", "www.news.cn", "finance.people.com.cn", "news.cctv.com",
    ]) expect(directory).toContain(source);
    const skillRoot = path.join(CONFIG_ROOT, "skills/device-service-insights");
    const prompt = await fs.readFile(path.join(skillRoot, "references/core-network.md"), "utf8");
    for (const term of ["算网协同", "意图NAS", "ACN", "AONR", "Token", "业务增长点"])
      expect(prompt).toContain(term);
    for (const file of ["SKILL.md", "references/report.md"]) {
      expect(await fs.readFile(path.join(skillRoot, file), "utf8")).toContain(
        "references/core-network.md"
      );
    }
    const debuggerAgent = await mockPrisma.predefined_agents.findFirstOrThrow({
      where: { name: "应用调试助手" },
    });
    expect(JSON.parse(debuggerAgent.tools)).toContain("app.preview");
    expect(JSON.parse(debuggerAgent.tools)).not.toContain("bash");
    expect(JSON.parse(debuggerAgent.skillIds)).toHaveLength(2);
    const builder = await mockPrisma.predefined_agents.findFirstOrThrow({
      where: { name: "工具应用构建助手" },
    });
    const builderSkill = await mockPrisma.predefined_agent_skills.findFirstOrThrow({
      where: { name: "tool-app-builder" },
    });
    expect(builder).toMatchObject({ enabled: true, showInRoster: true, runtimeKey: "default-react" });
    expect(builder.systemPrompt).toContain("把导引放在用户需要的位置");
    expect(JSON.parse(builder.skillIds)).toEqual([builderSkill.id]);
    expect(JSON.parse(builder.tools)).toEqual(expect.arrayContaining([
      "bash", "filesystem.write", "skill.activate", "skill.read_resource", "tool_app.preview", "tool_app.publish",
    ]));
    const defaultAssistant = await mockPrisma.predefined_agents.findFirst({
      where: { name: "通用助手" },
    });
    expect(defaultAssistant).toMatchObject({
      isBuiltinDefault: true,
      enabled: true,
      showInRoster: true,
      runtimeKey: "default-react",
    });
    expect(JSON.parse(defaultAssistant.skillIds)).toEqual([]);
    expect(JSON.parse(defaultAssistant.tools)).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/^3gpp\./)])
    );
    expect(
      (
        await mockPrisma.system_settings.findUnique({
          where: { label: "default_predefined_agent_id" },
        })
      ).value
    ).toBe(String(defaultAssistant.id));
    const experimental = await mockPrisma.predefined_agents.findFirst({
      where: { name: disk["agents/3gpp-review-experimental"].value.name },
    });
    expect(experimental.runtimeKey).toBe("default-react");
    expect(JSON.parse(experimental.tools)).not.toContain("agent.call");
    expect(JSON.parse(experimental.skillIds)).toHaveLength(2);
    const child = await mockPrisma.predefined_agents.findFirst({
      where: { name: "3GPP 提案前后分析助手" },
    });
    expect(child).toMatchObject({
      enabled: disk["agents/3gpp-proposal-analysis"].value.enabled,
      showInRoster: false,
      tools: null,
    });
    const evolution = await mockPrisma.predefined_agent_skills.findFirst({
      where: { name: "3gpp-proposal-evolution" },
    });
    const general = await mockPrisma.predefined_agents.findFirst({
      where: { name: disk["agents/3gpp-general"].value.name },
    });
    expect(JSON.parse(child.skillIds)).toContain(evolution.id);
    expect(JSON.parse(general.skillIds)).toContain(evolution.id);
    expect(
      (
        await mockPrisma.system_settings.findUnique({
          where: { label: SEED_SETTING },
        })
      ).value
    ).toBe("complete");
  });

  it("migrates legacy identities in place and keeps the installation default and global prompt", async () => {
    const skill = await mockPrisma.predefined_agent_skills.create({
      data: { name: "3gpp-tdocs", instructions: "Legacy" },
    });
    const review = await mockPrisma.predefined_agents.create({
      data: { name: "3GPP 提案分析助手（Skill）", systemPrompt: "Legacy" },
    });
    const general = await mockPrisma.predefined_agents.create({
      data: {
        name: "Custom fallback",
        systemPrompt: "Legacy",
        isBuiltinDefault: true,
        iconFilename: "keep.png",
      },
    });
    for (const data of [
      { label: "default_predefined_agent_id", value: String(review.id) },
      {
        label: "global_system_prompt",
        value: "Keep the administrator's prompt",
      },
      { label: "agent_skill_seed_3gpp_review_v17", value: "complete" },
    ])
      await mockPrisma.system_settings.create({ data });
    await seedRepositoryConfig();
    expect(await mockPrisma.predefined_agents.count()).toBe(13);
    expect(await mockPrisma.predefined_agent_skills.count()).toBe(13);
    expect(
      (
        await mockPrisma.predefined_agent_skills.findUnique({
          where: { id: skill.id },
        })
      ).name
    ).toBe("3gpp-review");
    expect(
      (
        await mockPrisma.predefined_agents.findUnique({
          where: { id: review.id },
        })
      ).name
    ).toBe(
      (await new ConfigFiles(CONFIG_ROOT).list())["agents/3gpp-review"].value
        .name
    );
    expect(
      await mockPrisma.predefined_agents.findUnique({
        where: { id: general.id },
      })
    ).toMatchObject({
      isBuiltinDefault: true,
      iconFilename: "keep.png",
      enabled: true,
      showInRoster: true,
      runtimeKey: "default-react",
    });
    expect(
      (
        await mockPrisma.system_settings.findUnique({
          where: { label: "default_predefined_agent_id" },
        })
      ).value
    ).toBe(String(review.id));
    expect(
      (
        await mockPrisma.system_settings.findUnique({
          where: { label: "global_system_prompt" },
        })
      ).value
    ).toBe("Keep the administrator's prompt");
  });

  it("does not overwrite later web edits on repeated initialization", async () => {
    await seedRepositoryConfig();
    const agent = await mockPrisma.predefined_agents.findFirst();
    await mockPrisma.predefined_agents.update({
      where: { id: agent.id },
      data: { systemPrompt: "Web edit" },
    });
    await seedRepositoryConfig();
    expect(
      (
        await mockPrisma.predefined_agents.findUnique({
          where: { id: agent.id },
        })
      ).systemPrompt
    ).toBe("Web edit");
    expect(await mockPrisma.agent_skill_revisions.count()).toBe(13);
  });

  it("reads cache-bearing historical revisions without changing pinned identities or accepting tampering", async () => {
    await seedRepositoryConfig();
    const { PredefinedAgentSkill } = predefinedAgentSkillModule;
    const { globalRevisionRoot } = packageModule;
    const record = await mockPrisma.predefined_agent_skills.findFirst({
      where: { name: "3gpp-review" },
    });
    const current = await PredefinedAgentSkill.get(record.id);
    const cachePath = "scripts/__pycache__/3gpp_tdocs.cpython-310.pyc";
    const cache = Buffer.from("historical interpreter bytes");
    const manifest = [
      ...current.files,
      {
        path: cachePath,
        size: cache.length,
        text: false,
        sha256: crypto.createHash("sha256").update(cache).digest("hex"),
      },
    ].sort((a, b) => a.path.localeCompare(b.path));
    const hasher = crypto.createHash("sha256");
    for (const file of manifest)
      hasher.update(`${file.path}\0${file.sha256}\0`);
    const legacyHash = hasher.digest("hex");
    const legacyRoot = globalRevisionRoot(record.id, legacyHash);
    await fs.cp(current.root, legacyRoot, { recursive: true });
    await fs.mkdir(path.dirname(path.join(legacyRoot, cachePath)), {
      recursive: true,
    });
    await fs.writeFile(path.join(legacyRoot, cachePath), cache);
    await mockPrisma.agent_skill_revisions.create({
      data: {
        id: crypto.randomUUID(),
        skillId: record.id,
        sha256: legacyHash,
        manifest: JSON.stringify(current.manifest),
        fileManifest: JSON.stringify(manifest),
        packagePath: `${record.id}/revisions/${legacyHash}`,
      },
    });
    await mockPrisma.predefined_agent_skills.update({
      where: { id: record.id },
      data: { activeRevision: legacyHash },
    });
    for (const editor of [false, true]) {
      const loaded = await PredefinedAgentSkill.get(record.id, { editor });
      expect(loaded.revision).toBe(legacyHash);
      expect(
        loaded.files.some((file) => file.path.includes("__pycache__"))
      ).toBe(false);
    }
    expect(
      (await PredefinedAgentSkill.getRevision(record.id, legacyHash)).revision
    ).toBe(legacyHash);
    const disk = await new ConfigFiles(CONFIG_ROOT).list();
    const database = await new ConfigDatabase(mockPrisma).list(
      { entries: {}, keys: {} },
      disk
    );
    expect(hash(database["skills/3gpp-review"].value)).toBe(
      hash(disk["skills/3gpp-review"].value)
    );
    await fs.writeFile(path.join(legacyRoot, cachePath), "changed cache");
    await expect(
      PredefinedAgentSkill.getRevision(record.id, legacyHash)
    ).rejects.toThrow("modified");
    await fs.writeFile(path.join(legacyRoot, cachePath), cache);
    await fs.appendFile(
      path.join(legacyRoot, "SKILL.md"),
      "\nchanged instructions\n"
    );
    await expect(
      PredefinedAgentSkill.getRevision(record.id, legacyHash)
    ).rejects.toThrow("modified");
  });

  it.each([
    "agent_config_seed_v1",
    "agent_config_seed_v2",
    "agent_config_seed_v14",
    "agent_config_seed_v20",
    "agent_config_seed_v24",
    "agent_config_seed_v25",
    "agent_config_seed_v26",
    "agent_config_seed_v27",
  ])(
    "upgrades %s and binds every shared Skill dependency",
    async (previousVersion) => {
      await mockPrisma.system_settings.create({
        data: { label: previousVersion, value: "complete" },
      });
      await seedRepositoryConfig();
      const definitions = await new ConfigFiles(CONFIG_ROOT).list();
      for (const key of [
        "3gpp-feature-matrix",
        "3gpp-position-evolution",
        "3gpp-review-experimental",
        "3gpp-markdown",
        "3gpp-general",
      ]) {
        const definition = definitions[`agents/${key}`].value;
        const agent = await mockPrisma.predefined_agents.findFirst({
          where: { name: definition.name },
        });
        const skills = await mockPrisma.predefined_agent_skills.findMany({
          where: { id: { in: JSON.parse(agent.skillIds) } },
        });
        expect(skills.map((skill) => skill.name)).toContain("3gpp-review");
      }
      const split = definitions["agents/3gpp-split-docx"].value;
      const splitAgent = await mockPrisma.predefined_agents.findFirst({
        where: { name: split.name },
      });
      expect(splitAgent.runtimeKey).toBe("default-react");
      expect(splitAgent.tools).toBeNull();
      expect(JSON.parse(splitAgent.runtimeConfig)).toEqual(split.runtimeConfig);
      const splitSkills = await mockPrisma.predefined_agent_skills.findMany({
        where: { id: { in: JSON.parse(splitAgent.skillIds) } },
      });
      expect(splitSkills.map((skill) => skill.name)).toContain(
        "3gpp-split-docx"
      );
    }
  );

  it("upgrades v15 installations to the current download Skill package", async () => {
    await mockPrisma.system_settings.create({
      data: { label: "agent_config_seed_v15", value: "complete" },
    });
    await seedRepositoryConfig();
    expect(
      (
        await mockPrisma.system_settings.findUnique({
          where: { label: SEED_SETTING },
        })
      ).value
    ).toBe("complete");
    const disk = await new ConfigFiles(CONFIG_ROOT).list();
    const database = await new ConfigDatabase(mockPrisma).list(
      { entries: {}, keys: {} },
      disk
    );
    expect(hash(database["skills/3gpp-review"].value)).toBe(
      hash(disk["skills/3gpp-review"].value)
    );
    const first = await mockPrisma.predefined_agent_skills.findFirst({
      where: { name: "3gpp-review" },
    });
    await seedRepositoryConfig();
    const repeated = await mockPrisma.predefined_agent_skills.findFirst({
      where: { name: "3gpp-review" },
    });
    expect(repeated.activeRevision).toBe(first.activeRevision);
  });

  it("never seeds while live repository sync is enabled", async () => {
    process.env.AGENT_CONFIG_SYNC_ENABLED = "true";
    await seedRepositoryConfig();
    expect(await mockPrisma.predefined_agents.count()).toBe(0);
    expect(await mockPrisma.system_settings.count()).toBe(0);
  });

  it.each([
    {},
    { "global-prompt": { value: "" } },
    {
      "global-prompt": { value: "" },
      "skills/test": { error: "Broken package" },
      "agents/test": { value: {} },
    },
    {
      "global-prompt": { value: "" },
      "skills/test": {
        value: { skillMd: "---\nname: test\ndescription: test\n---\nTest" },
      },
      "agents/test": { value: { name: "Test", skills: ["missing"] } },
    },
  ])(
    "rejects missing or invalid definitions before changing the database",
    async (definitions) => {
      vi.spyOn(ConfigFiles.prototype, "list").mockResolvedValue(definitions);
      await expect(seedRepositoryConfig()).rejects.toThrow();
      expect(await mockPrisma.predefined_agents.count()).toBe(0);
      expect(await mockPrisma.predefined_agent_skills.count()).toBe(0);
      expect(await mockPrisma.system_settings.count()).toBe(0);
    }
  );

  it("rejects ambiguous existing names instead of choosing an arbitrary record", async () => {
    for (const data of [
      { name: "3GPP 提案分析助手", systemPrompt: "First" },
      { name: "3GPP 提案分析助手", systemPrompt: "Second" },
    ])
      await mockPrisma.predefined_agents.create({ data });
    await expect(seedRepositoryConfig()).rejects.toThrow("Ambiguous");
    expect(await mockPrisma.predefined_agents.count()).toBe(2);
    expect(await mockPrisma.predefined_agent_skills.count()).toBe(0);
  });

  it("rejects a renamed fallback that also matches another definition", async () => {
    await mockPrisma.predefined_agents.create({
      data: {
        name: "3GPP 提案分析助手",
        systemPrompt: "Keep",
        isBuiltinDefault: true,
      },
    });
    await expect(seedRepositoryConfig()).rejects.toThrow(
      "multiple definitions"
    );
    expect(await mockPrisma.predefined_agents.count()).toBe(1);
    expect(await mockPrisma.predefined_agent_skills.count()).toBe(0);
  });

  it("rolls back database changes if a package import fails", async () => {
    const apply = ConfigDatabase.prototype.apply;
    vi.spyOn(ConfigDatabase.prototype, "apply").mockImplementation(function (
      ...args
    ) {
      if (args[1].startsWith("agents/")) throw new Error("Import failed");
      return apply.apply(this, args);
    });
    await expect(seedRepositoryConfig()).rejects.toThrow("Import failed");
    expect(await mockPrisma.predefined_agents.count()).toBe(0);
    expect(await mockPrisma.predefined_agent_skills.count()).toBe(0);
    expect(await mockPrisma.agent_skill_revisions.count()).toBe(0);
    expect(await mockPrisma.system_settings.count()).toBe(0);
  });
});
