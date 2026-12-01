import type { Prisma, predefined_agents } from "@prisma/client";
import prisma from "../utils/prisma/index.ts";
import { DisplayOrder, sortItems } from "./displayOrder.ts";
import { parseJsonObject } from "../utils/http/jsonObject.ts";
import { safeJsonParse } from "../utils/http/index.ts";
import { errorMessage } from "../utils/errors/message.ts";
import { PredefinedAgentSkill } from "./predefinedAgentSkill.ts";
import {
  PredefinedQuickTask,
  prepareBindings,
  type Bindings,
} from "./predefinedQuickTask.ts";
import { SystemSettings } from "./systemSettings.ts";
import { DEFAULT_RUNTIME_KEY } from "../agent-system/runtimes/registry.ts";
import { enabled, synchronizeWrites } from "../config-sync/index.ts";

type AgentInput = Partial<
  Omit<
    predefined_agents,
    | "wizard"
    | "tools"
    | "examplePrompts"
    | "skillIds"
    | "quickTaskIds"
    | "runtimeConfig"
  >
> &
  Bindings & {
    tools?: string[] | null;
    examplePrompts?: unknown[];
    skillIds?: number[];
    runtimeConfig?: Record<string, unknown>;
  };
function parseIds(value: string | null) {
  const ids = safeJsonParse(value, []);
  return Array.isArray(ids) ? ids.map(Number).filter(Number.isInteger) : [];
}
function normalizeAgent(agent: predefined_agents | null) {
  if (!agent) return null;
  const toolIds = safeJsonParse(agent.tools, []);
  const tools =
    agent.tools === null
      ? null
      : Array.isArray(toolIds)
        ? toolIds.filter((item): item is string => typeof item === "string")
        : [];
  const skillIds = parseIds(agent.skillIds);
  const quickTaskIds = parseIds(agent.quickTaskIds);
  return {
    ...agent,
    tools,
    examplePrompts: safeJsonParse(agent.examplePrompts, []),
    wizard: safeJsonParse(agent.wizard, null),
    runtimeKey: agent.runtimeKey || DEFAULT_RUNTIME_KEY,
    runtimeConfig: parseJsonObject(agent.runtimeConfig),
    skillIds,
    quickTaskIds,
    iconUrl: agent.iconFilename
      ? `/api/predefined-agents/${agent.id}/icon?v=${new Date(
          agent.lastUpdatedAt
        ).getTime()}`
      : null,
  };
}

async function resolveQuickTasks(agents: ReturnType<typeof normalizeAgent>[]) {
  if (!agents.some((agent) => agent?.quickTaskIds.length)) return agents;
  const tasks = await PredefinedQuickTask.all();
  const order = await DisplayOrder.ids("quick-tasks");
  return agents.map((agent) =>
    agent
      ? {
          ...agent,
          wizard: agent.quickTaskIds.length
            ? sortItems(
                agent.quickTaskIds
                  .map((id) => tasks.find((task) => task.id === id))
                  .filter((item) => item != null),
                order
              ).map((task) => task.definition)
            : agent.wizard,
        }
      : null
  );
}

const PredefinedAgent = {
  all: async function ({ enabledOnly = false, rosterOnly = false } = {}) {
    try {
      const where = {
        ...(enabledOnly ? { enabled: true } : {}),
        ...(rosterOnly ? { showInRoster: true } : {}),
      };
      const agents = await prisma.predefined_agents.findMany({
        where: Object.keys(where).length ? where : undefined,
        orderBy: [{ isBuiltinDefault: "desc" }, { name: "asc" }, { id: "asc" }],
      });
      return await resolveQuickTasks(
        await DisplayOrder.apply(
          "agents",
          agents.map(normalizeAgent).filter((agent) => agent !== null)
        )
      );
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },

  get: async function (
    id: number,
    {
      enabledOnly = false,
      rosterOnly = false,
      withSkills = false,
      withQuickTasks = false,
    } = {}
  ) {
    try {
      const record = await prisma.predefined_agents.findFirst({
        where: {
          id: Number(id),
          ...(enabledOnly ? { enabled: true } : {}),
          ...(rosterOnly ? { showInRoster: true } : {}),
        },
      });
      const [agent] = await resolveQuickTasks([normalizeAgent(record)]);
      if (!agent || (!withSkills && !withQuickTasks)) return agent;
      return {
        ...agent,
        ...(withSkills
          ? { skills: await PredefinedAgentSkill.whereIds(agent.skillIds) }
          : {}),
        ...(withQuickTasks
          ? {
              quickTasks: await PredefinedQuickTask.all({
                includeArchived: true,
              }).then((tasks) =>
                tasks.filter((task) => agent.quickTaskIds.includes(task.id))
              ),
            }
          : {}),
      };
    } catch (error) {
      console.error(errorMessage(error));
      return null;
    }
  },

  create: async function (
    data: AgentInput & Pick<predefined_agents, "name" | "systemPrompt">
  ) {
    try {
      const agent = await prisma.$transaction(async (client) => {
        const bindings = await prepareBindings(client, data);
        return client.predefined_agents.create({
          data: {
            name: data.name,
            description: data.description || "",
            welcomeMessage: data.welcomeMessage || null,
            examplePrompts: JSON.stringify(data.examplePrompts || []),
            wizard: data.wizard == null ? null : JSON.stringify(data.wizard),
            tools:
              data.tools === null ? null : JSON.stringify(data.tools || []),
            skillIds: JSON.stringify(data.skillIds || []),
            quickTaskIds: JSON.stringify(data.quickTaskIds || []),
            systemPrompt: data.systemPrompt,
            runtimeKey: data.runtimeKey || DEFAULT_RUNTIME_KEY,
            runtimeConfig: JSON.stringify(data.runtimeConfig || {}),
            enabled: data.enabled !== false,
            showInRoster: data.showInRoster !== false,
            ...bindings,
          },
        });
      });
      return (await resolveQuickTasks([normalizeAgent(agent)]))[0];
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "INVALID_QUICK_TASK"
      )
        throw error;
      console.error(errorMessage(error));
      return null;
    }
  },

  update: async function (id: number, data: AgentInput = {}) {
    try {
      const {
        wizard,
        tools,
        examplePrompts,
        skillIds,
        quickTaskIds,
        runtimeConfig,
        ...columns
      } = data;
      const updates: Prisma.predefined_agentsUncheckedUpdateInput = {
        ...columns,
        lastUpdatedAt: new Date(),
      };
      if (Object.hasOwn(data, "wizard"))
        updates.wizard = wizard == null ? null : JSON.stringify(wizard);
      if (Object.hasOwn(data, "tools"))
        updates.tools = tools === null ? null : JSON.stringify(tools || []);
      if (Object.hasOwn(data, "examplePrompts"))
        updates.examplePrompts = JSON.stringify(examplePrompts || []);
      if (Object.hasOwn(data, "skillIds"))
        updates.skillIds = JSON.stringify(skillIds || []);
      if (Object.hasOwn(data, "quickTaskIds"))
        updates.quickTaskIds = JSON.stringify(quickTaskIds || []);
      if (Object.hasOwn(data, "runtimeConfig"))
        updates.runtimeConfig = JSON.stringify(runtimeConfig || {});
      const agent = await prisma.$transaction(async (client) => {
        const bindings = await prepareBindings(client, data);
        return client.predefined_agents.update({
          where: { id: Number(id) },
          data: { ...updates, ...bindings },
        });
      });
      return (await resolveQuickTasks([normalizeAgent(agent)]))[0];
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "INVALID_QUICK_TASK"
      )
        throw error;
      console.error(errorMessage(error));
      return null;
    }
  },

  delete: async function (id: number) {
    try {
      const agent = await this.get(id);
      if (!agent || agent.isBuiltinDefault) return false;
      if (enabled()) {
        return !!(await this.update(id, { enabled: false }));
      }
      await prisma.predefined_agents.delete({ where: { id: Number(id) } });
      return true;
    } catch (error) {
      console.error(errorMessage(error));
      return false;
    }
  },

  defaultId: async function () {
    const value = Number(
      await SystemSettings.getValueOrFallback(
        { label: "default_predefined_agent_id" },
        null
      )
    );
    if (Number.isInteger(value) && value >= 1) {
      const agent = await this.get(value, {
        enabledOnly: true,
        rosterOnly: true,
      });
      if (agent?.id) return agent.id;
    }
    const builtin = await prisma.predefined_agents.findFirst({
      where: { isBuiltinDefault: true, enabled: true, showInRoster: true },
      select: { id: true },
    });
    return builtin?.id || null;
  },

  setDefault: async function (id: number) {
    const agent = await this.get(id, {
      enabledOnly: true,
      rosterOnly: true,
    });
    if (!agent) return false;
    const { success } = await SystemSettings.updateSettings({
      default_predefined_agent_id: agent.id,
    });
    return success;
  },
};

synchronizeWrites(PredefinedAgent, ["create", "update", "delete"]);

export { PredefinedAgent, normalizeAgent };
