import type { resolveAgent } from "./agents.ts";
type Agent = NonNullable<Awaited<ReturnType<typeof resolveAgent>>>;
import { composeSystemPrompt } from "../utils/systemPrompt.ts";
import { skillCatalogPrompt } from "../agent-skills/registry.ts";

async function composeAgentPrompt({
  agent,
  user = null,
  workspace = null,
  runtimePrompt = null,
  includeSkillCatalog = true,
  visibleToolIds = null,
  enforceSkillToolRestrictions = false,
}: Omit<Parameters<typeof composeSystemPrompt>[0], "basePrompt"> & {
  agent: Agent;
  runtimePrompt?: string | null;
  includeSkillCatalog?: boolean;
  visibleToolIds?: string[] | null;
  enforceSkillToolRestrictions?: boolean;
}) {
  const catalog = includeSkillCatalog
    ? await skillCatalogPrompt(agent, workspace, null, {
        visibleToolIds,
        userId: user?.id,
        enforceAllowedTools: enforceSkillToolRestrictions,
      })
    : "";
  const basePrompt = [
    agent?.systemPrompt ||
      "You are a helpful Agent. Complete the user's request using the available tools.",
    catalog || null,
  ]
    .filter(Boolean)
    .join("\n\n");

  const composed = await composeSystemPrompt({ basePrompt, user, workspace });
  return [
    composed,
    runtimePrompt
      ? `<request_system_prompt>\n${runtimePrompt}\n</request_system_prompt>`
      : null,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export { composeAgentPrompt };
