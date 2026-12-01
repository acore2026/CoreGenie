import {
  isInteropZodObject,
  isInteropZodSchema,
} from "@langchain/core/utils/types";
import type { AgentToolContext } from "./context.ts";
import { loadMcpTools } from "@langchain/mcp-adapters";
import { MCPCompatibilityLayer } from "../utils/MCP/index.ts";
import { defineTool, toLangChainTool } from "./descriptor.ts";

async function activeMcpTools(
  context: AgentToolContext,
  allowed: Set<string> | null = null
) {
  const hypervisor = new MCPCompatibilityLayer();
  await hypervisor.bootMCPServers();
  const tools = [];
  for (const [serverName, client] of Object.entries(hypervisor.mcps)) {
    if (allowed && !allowed.has(`@@mcp_${serverName}`)) continue;
    const suppressed = new Set(hypervisor.getSuppressedTools(serverName));
    for (const mcpTool of await loadMcpTools(serverName, client)) {
      const schema = mcpTool.schema;
      if (isInteropZodSchema(schema) && !isInteropZodObject(schema))
        throw new Error("Expected an MCP JSON schema.");
      const baseName = mcpTool.name.replace(`${serverName}__`, "");
      if (suppressed.has(baseName) || suppressed.has(mcpTool.name)) continue;
      tools.push(
        toLangChainTool(
          defineTool({
            id: `mcp.${serverName}.${baseName}`,
            name: mcpTool.name,
            description:
              mcpTool.description ||
              `Run ${baseName} on MCP server ${serverName}.`,
            schema,
            execute: (args) => mcpTool.invoke(args),
          }),
          context
        )
      );
    }
  }
  return tools;
}

export { activeMcpTools };
