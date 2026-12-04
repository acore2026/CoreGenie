import path from "node:path";
import prisma from "../utils/prisma/index.ts";
import { serverRoot } from "../utils/paths.mts";
import { enabled } from "../config-sync/index.ts";
import { ConfigFiles } from "../config-sync/files.ts";
import { ConfigDatabase } from "../config-sync/database.ts";
import type { ConfigValue, SyncState } from "../config-sync/values.ts";
import { parseSkillMarkdown } from "./package.ts";
// Replaces the three independent 3GPP seed versions. Bump this when changing
// bundled definitions for installations that do not use repository sync.
const SEED_SETTING = "agent_config_seed_v23";
const CONFIG_ROOT = path.resolve(serverRoot, "../agent-config");
const LEGACY_NAMES: Record<string, string[]> = {
  "skills/3gpp-review": ["3gpp-tdocs"],
  "agents/3gpp-review": ["3GPP 提案分析助手（Skill）"],
};
let seedPromise: Promise<void> | null = null;

async function seedRepositoryConfig() {
  // Never run a second writer alongside the live synchronizer.
  if (enabled()) return;
  const completed = await prisma.system_settings.findUnique({
    where: { label: SEED_SETTING },
  });
  if (completed?.value === "complete") return;

  const definitions = await new ConfigFiles(CONFIG_ROOT).list();
  if (!definitions["global-prompt"])
    throw new Error("Bundled global-prompt.md is missing.");
  const keys = Object.keys(definitions).sort(
    (a, b) =>
      Number(!a.startsWith("skills/")) - Number(!b.startsWith("skills/")) ||
      Number(a.startsWith("agents/")) - Number(b.startsWith("agents/")) ||
      a.localeCompare(b)
  );
  if (
    !keys.some((key) => key.startsWith("agents/")) ||
    !keys.some((key) => key.startsWith("skills/"))
  )
    throw new Error("Bundled Agent or Skill definitions are missing.");
  const names: Record<string, string> = {};
  const values: Record<string, ConfigValue> = {};
  const seen = new Set();
  for (const key of keys) {
    const { value, error } = definitions[key];
    if (error)
      throw new Error(`Invalid bundled configuration ${key}: ${error}`);
    if (value === undefined)
      throw new Error(`Missing bundled configuration: ${key}`);
    values[key] = value;
    if (key === "global-prompt") continue;
    if (typeof value === "string")
      throw new Error(`Invalid bundled configuration: ${key}`);
    if ("skillMd" in value) {
      const parsed = parseSkillMarkdown(value.skillMd);
      if (!parsed.valid || !parsed.manifest)
        throw new Error(parsed.errors.join(" "));
      names[key] = parsed.manifest.name;
    } else names[key] = "id" in value ? value.id : value.name;
    const identity = `${key.split("/")[0]}:${names[key]}`;
    if (seen.has(identity))
      throw new Error(`Duplicate bundled name: ${identity}`);
    seen.add(identity);
    if ("skills" in value)
      for (const skill of value.skills)
        if (!definitions[`skills/${skill}`])
          throw new Error(`Missing bundled Skill ${skill} for ${key}`);
    if ("skills" in value)
      for (const task of value.quickTasks || [])
        if (!definitions[`quick-tasks/${task}`])
          throw new Error(`Missing bundled quick task ${task} for ${key}`);
  }

  // Seed definitions and the version marker together. Existing revision files
  // remain available to historical runs; no repository files are written.
  await prisma.$transaction(
    async (client) => {
      if (
        (
          await client.system_settings.findUnique({
            where: { label: SEED_SETTING },
          })
        )?.value === "complete"
      )
        return;
      const records = {
        agents: await client.predefined_agents.findMany(),
        skills: await client.predefined_agent_skills.findMany(),
        "quick-tasks": await client.predefined_quick_tasks.findMany(),
      };
      const state: SyncState = { entries: {}, keys: {} };
      const database = new ConfigDatabase(prisma);
      const ids: Record<string, number | undefined> = {};
      const claimed = new Set();
      for (const key of keys) {
        if (key === "global-prompt") continue;
        const kind = key.split("/")[0];
        if (kind !== "agents" && kind !== "skills" && kind !== "quick-tasks")
          throw new Error(`Unknown seed key: ${key}`);
        const candidates = records[kind].filter(
          (record) =>
            ("key" in record ? record.key : record.name) === names[key] ||
            ("name" in record &&
              (LEGACY_NAMES[key] || []).includes(record.name)) ||
            (key === "agents/general-assistant" &&
              "isBuiltinDefault" in record &&
              record.isBuiltinDefault)
        );
        if (candidates.length > 1)
          throw new Error(`Ambiguous existing configuration: ${key}`);
        ids[key] = candidates[0]?.id;
        if (ids[key]) {
          const identity = `${kind}:${ids[key]}`;
          if (claimed.has(identity))
            throw new Error(
              `Existing record matches multiple definitions: ${key}`
            );
          claimed.add(identity);
        }
      }
      for (const key of keys) {
        // A global prompt may already have been edited before this seed existed.
        if (
          key === "global-prompt" &&
          (await client.system_settings.findUnique({
            where: { label: "global_system_prompt" },
          }))
        )
          continue;
        const id = await database.apply(
          client,
          key,
          values[key],
          ids[key],
          state
        );
        state.entries[key] = { id };
        if (!id) continue;
        if (key === "agents/general-assistant") {
          await client.predefined_agents.update({
            where: { id },
            data: { isBuiltinDefault: true },
          });
        }
        if (key.startsWith("agents/") && ids[key]) {
          const existing = records.agents.find(
            (agent) => agent.id === ids[key]
          );
          if (
            existing &&
            (existing.wizard ||
              JSON.parse(existing.quickTaskIds || "[]").length)
          ) {
            await client.predefined_agents.update({
              where: { id },
              data: {
                wizard: existing.wizard,
                quickTaskIds: existing.quickTaskIds || "[]",
              },
            });
          }
        }
      }
      const { migrateLegacy } =
        await import("../models/predefinedQuickTask.ts");
      await migrateLegacy(client);
      const generalAssistantId = state.entries["agents/general-assistant"]?.id;
      if (generalAssistantId) {
        const existingDefault = await client.system_settings.findUnique({
          where: { label: "default_predefined_agent_id" },
        });
        if (!existingDefault?.value) {
          await client.system_settings.upsert({
            where: { label: "default_predefined_agent_id" },
            create: {
              label: "default_predefined_agent_id",
              value: String(generalAssistantId),
            },
            update: {
              value: String(generalAssistantId),
              lastUpdatedAt: new Date(),
            },
          });
        }
      }
      await client.system_settings.upsert({
        where: { label: SEED_SETTING },
        create: { label: SEED_SETTING, value: "complete" },
        update: { value: "complete", lastUpdatedAt: new Date() },
      });
    },
    { timeout: 30000 }
  );
}

async function seedBuiltinSkills() {
  if (enabled() || process.env.NODE_ENV === "test") return;
  if (!seedPromise) {
    seedPromise = seedRepositoryConfig().catch((error) => {
      seedPromise = null;
      throw error;
    });
  }
  return seedPromise;
}

export { seedBuiltinSkills, seedRepositoryConfig, SEED_SETTING, CONFIG_ROOT };
