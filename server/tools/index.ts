import type { RegisteredTool } from "./descriptor.ts";
import type { RosterEntry } from "./subagent.ts";
import type { AgentToolContext } from "./context.ts";
type Selection = Iterable<string> | null;
type Agent = { tools?: unknown };
interface SelectionOptions {
  allowActions?: boolean;
  availableAgents?: RosterEntry[];
  excludeToolIds?: string[];
  strictSelection?: boolean;
}
import { ResourceRegistry } from "../resources/registry.ts";
import { toLangChainTool } from "./descriptor.ts";
import { previewApp } from "./appPreview.ts";
import * as toolApps from "./toolApps.ts";
import * as sandbox from "./sandbox.ts";
import * as filesystem from "./filesystem.ts";
import * as memory from "./memory.ts";
import * as web from "./web.ts";
import * as rag from "./rag.ts";
import * as userInput from "./userInput.ts";
import * as skills from "./skills.ts";
import * as vision from "./vision.ts";
import * as knowledge from "./knowledge.ts";
import * as globalKnowledge from "./globalKnowledge.ts";
import * as threeGpp from "./threeGpp/index.ts";
import * as schedule from "./schedule.ts";
import { readCatalog } from "./referenceCatalog.ts";

/** @type {ResourceRegistry<ReturnType<typeof import("./descriptor.ts").defineTool>>} */
const toolRegistry = new ResourceRegistry<RegisteredTool>("tool");
for (const descriptor of [
  ...Object.values(sandbox),
  ...Object.values(toolApps),
  previewApp,
  ...Object.values(filesystem),
  ...Object.values(memory),
  web.webSearch,
  web.webFetch,
  rag.knowledgeSearch,
  userInput.askUser,
  skills.activateSkill,
  skills.readSkillResource,
  vision.inspectImage,
  knowledge.ingestDocuments,
  knowledge.publishReport,
  globalKnowledge.listGlobalKnowledge,
  globalKnowledge.ingestGlobalKnowledge,
  globalKnowledge.replaceGlobalKnowledge,
  globalKnowledge.removeGlobalKnowledge,
  threeGpp.resolveMeeting,
  threeGpp.downloadProposals,
  threeGpp.convertMarkdown,
  schedule.createScheduledJob,
  readCatalog,
]) {
  toolRegistry.register(descriptor);
}

const TOOL_ID_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  "rag.search": "knowledge.search",
  rag_search: "knowledge.search",
  "filesystem-search": "filesystem.search",
  "filesystem-search-files": "filesystem.search",
  filesystem_search_files: "filesystem.search",
  "filesystem-read": "filesystem.read",
  "filesystem-read-text-file": "filesystem.read",
  "filesystem-read-multiple-files": "filesystem.read",
  filesystem_read_text_file: "filesystem.read",
  filesystem_read_multiple_files: "filesystem.read",
  "filesystem-list": "filesystem.list",
  "filesystem-list-directory": "filesystem.list",
  filesystem_list_directory: "filesystem.list",
  "filesystem-write": "filesystem.write",
  "filesystem-edit-file": "filesystem.write",
  filesystem_edit_file: "filesystem.write",
});

function normalizeToolId(toolId: unknown) {
  const value = String(toolId || "").trim();
  const normalized = TOOL_ID_ALIASES[value] || value;
  return (
    toolRegistry
      .list()
      .find(
        (descriptor) =>
          descriptor.id === normalized || descriptor.name === normalized
      )?.id || normalized
  );
}

function normalizedSelection(allowed: Iterable<string>) {
  return new Set([...allowed].map(normalizeToolId));
}

function legacySelectionAllows(
  allowed: Selection,
  descriptor: { id: string; name: string }
) {
  if (!allowed) return true;
  const normalized = normalizedSelection(allowed);
  if (
    normalized.has(normalizeToolId(descriptor.id)) ||
    normalized.has(normalizeToolId(descriptor.name))
  )
    return true;
  if (
    descriptor.id.startsWith("filesystem.") &&
    normalized.has("filesystem-agent")
  )
    return true;
  if (descriptor.id === "knowledge.search" && normalized.has("rag-memory"))
    return true;
  if (descriptor.id.startsWith("memory.") && normalized.has("memory"))
    return true;
  if (
    descriptor.id.startsWith("web.") &&
    (normalized.has("web-browsing") || normalized.has("web-scraping"))
  )
    return true;
  return false;
}

function taskSelectionAllows(
  allowed: Selection,
  descriptor: { id: string; name: string },
  strictSelection = false
) {
  if (
    !strictSelection &&
    (descriptor.id.startsWith("skill.") || descriptor.id === "schedule.create")
  )
    return true;
  return legacySelectionAllows(allowed, descriptor);
}

function visibleToolDescriptorsForAgent(
  agent: Agent,
  {
    allowActions = true,
    excludeToolIds = [],
    strictSelection = false,
  }: SelectionOptions = {}
) {
  const allowed = Array.isArray(agent?.tools) ? new Set(agent.tools) : null;
  const excluded = new Set(excludeToolIds.map(normalizeToolId));
  return toolRegistry
    .list()
    .filter((descriptor) => !excluded.has(descriptor.id))
    .filter((descriptor) =>
      taskSelectionAllows(allowed, descriptor, strictSelection)
    )
    .filter((descriptor) => allowActions || descriptor.action === false);
}

async function toolsForAgent(
  agent: Agent,
  context: AgentToolContext,
  {
    allowActions = true,
    availableAgents = [],
    excludeToolIds = [],
    strictSelection = false,
  }: SelectionOptions = {}
) {
  const allowed = Array.isArray(agent?.tools) ? new Set(agent.tools) : null;
  const tools = visibleToolDescriptorsForAgent(agent, {
    allowActions,
    excludeToolIds,
    strictSelection,
  }).map((descriptor) => toLangChainTool(descriptor, context));
  if (
    allowActions &&
    availableAgents.length > 0 &&
    legacySelectionAllows(allowed, { id: "agent.call", name: "call_agent" })
  ) {
    const { createSubagentTool } = await import("./subagent.ts");
    tools.push(createSubagentTool(context, availableAgents));
  }
  if (allowActions) {
    const { activeMcpTools } = await import("./mcp.ts");
    tools.push(...(await activeMcpTools(context, allowed)));
  }
  return tools;
}

export {
  legacySelectionAllows,
  normalizeToolId,
  taskSelectionAllows,
  toolRegistry,
  toolsForAgent,
  visibleToolDescriptorsForAgent,
};

export * from "./descriptor.ts";
