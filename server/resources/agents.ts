import { PredefinedAgent } from "../models/predefinedAgent.ts";

async function resolveAgent(agentId: number | null = null, strict = false) {
  const { seedBuiltinSkills } = await import("../agent-skills/seed.ts");
  await seedBuiltinSkills();
  if (agentId) {
    const selected = await PredefinedAgent.get(agentId, {
      enabledOnly: true,
      withSkills: true,
    });
    if (selected || strict) return selected;
  }

  const defaultId = await PredefinedAgent.defaultId();
  if (defaultId) {
    const selected = await PredefinedAgent.get(defaultId, {
      enabledOnly: true,
      withSkills: true,
    });
    if (selected) return selected;
  }

  const agents = (await PredefinedAgent.all({ enabledOnly: true })).filter(
    (agent) => agent !== null
  );
  const builtin = agents.find((agent) => agent.isBuiltinDefault) || agents[0];
  return builtin
    ? PredefinedAgent.get(builtin.id, { enabledOnly: true, withSkills: true })
    : null;
}

async function agentListForPrompt(
  currentAgentId: number | null = null,
  pinnedAgentId?: number | null
) {
  if (pinnedAgentId) return [];
  const agents = (await PredefinedAgent.all({ enabledOnly: true })).filter(
    (agent) => agent !== null
  );
  return agents
    .filter((agent) => agent.id !== currentAgentId)
    .map(({ id, name, description, tools }) => ({
      id,
      name,
      description,
      tools,
    }));
}

export { resolveAgent, agentListForPrompt };
