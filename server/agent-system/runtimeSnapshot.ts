import type { AgentSubmission } from "./submission.ts";
import type { resolveAgent } from "../resources/agents.ts";
type Agent = NonNullable<Awaited<ReturnType<typeof resolveAgent>>>;
type SkillRef = {
  id: number;
  name: string;
  description: string;
  revision: string;
};
type SnapshotAgent = Agent & { skills?: SkillRef[] };
type SnapshotOptions = Pick<
  AgentSubmission,
  "workspace" | "user" | "configuration"
> & { agent: SnapshotAgent };
import { composeAgentPrompt } from "../resources/prompts.ts";
import { selectedProvider } from "../resources/models.ts";
import {
  DEFAULT_RUNTIME_KEY,
  normalizeRuntimeConfig,
  runtimeDefinition,
} from "./runtimes/registry.ts";

function selectedModel(
  workspace: AgentSubmission["workspace"],
  configuration: Record<string, unknown> = {}
) {
  return (
    (typeof configuration.model === "string" ? configuration.model : null) ||
    workspace?.agentModel ||
    workspace?.chatModel ||
    (selectedProvider(workspace) === "openai"
      ? process.env.OPEN_MODEL_PREF
      : process.env.GENERIC_OPEN_AI_MODEL_PREF) ||
    null
  );
}

function agentSnapshot(agent: SnapshotAgent) {
  return {
    id: agent.id,
    name: agent.name,
    description: agent.description || "",
    systemPrompt: agent.systemPrompt,
    tools: agent.tools,
    skillIds: agent.skillIds || [],
    ...(Array.isArray(agent.skills) &&
    agent.skills.every((skill) => skill.revision)
      ? {
          pinnedSkills: agent.skills.map(({ id, name, revision }) => ({
            id,
            name,
            revision,
          })),
        }
      : {}),
    skills: (agent.skills || []).map((skill) => ({
      id: skill.id,
      name: skill.name,
      description: skill.description || "",
      revision: skill.revision || null,
    })),
  };
}

async function createRuntimeSnapshot({
  agent,
  workspace,
  user = null,
  configuration = {},
}: SnapshotOptions) {
  const key = agent.runtimeKey || DEFAULT_RUNTIME_KEY;
  const definition = runtimeDefinition(key);
  const runtimeConfig = normalizeRuntimeConfig(key, agent.runtimeConfig || {});
  const fallbackModel = selectedModel(workspace, configuration);
  return {
    runtimeKey: definition.id,
    runtimeVersion: definition.version,
    runtimeSnapshot: {
      agent: agentSnapshot(agent),
      runtimeConfig,
      provider: selectedProvider(workspace),
      selectedModel: fallbackModel,
      roleModels: {
        controller:
          runtimeConfig.controllerModel ||
          runtimeConfig.plannerModel ||
          fallbackModel,
        planner:
          runtimeConfig.controllerModel ||
          runtimeConfig.plannerModel ||
          fallbackModel,
        worker: runtimeConfig.workerModel || fallbackModel,
        reviewer: runtimeConfig.reviewerModel || fallbackModel,
        vision: runtimeConfig.visionModel || fallbackModel,
        synthesizer:
          runtimeConfig.controllerModel ||
          runtimeConfig.plannerModel ||
          fallbackModel,
      },
      systemPrompt: await composeAgentPrompt({
        agent,
        user,
        workspace,
        runtimePrompt:
          typeof configuration.systemPrompt === "string"
            ? configuration.systemPrompt
            : null,
        includeSkillCatalog: false,
      }),
      createdAt: new Date().toISOString(),
    },
  };
}

export { agentSnapshot, createRuntimeSnapshot, selectedModel };
