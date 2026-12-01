import { safeJsonParse } from "../../utils/http/index.js";

export const scheduledJobTools = {
  toolsForRun: function (storedTools: string | null) {
    if (storedTools === null) return undefined;
    const tools = safeJsonParse(storedTools, []);
    if (
      Array.isArray(tools) &&
      tools.some((id) =>
        /^(gmail|google-calendar|outlook)-agent(?:#|$)/.test(id)
      )
    ) {
      throw new Error(
        "此定时任务使用了已移除的邮件或日历工具。请编辑任务并重新选择工具。"
      );
    }
    return tools;
  },

  availableTools: async function () {
    const { toolRegistry } = await import("../../tools/index.js");
    const { default: MCPCompatibilityLayer } =
      await import("../../utils/MCP/index.js");
    const categories = [
      {
        category: "agent-tools",
        name: "Agent Tools",
        items: toolRegistry
          .list()
          .filter((tool) => tool.id !== "schedule.create")
          .map((tool) => ({
            id: tool.id,
            name: tool.name,
            description: tool.description,
          })),
      },
    ];
    const servers = await new MCPCompatibilityLayer().servers().catch(() => []);
    if (servers.length)
      categories.push({
        category: "mcp-servers",
        name: "MCP Servers",
        items: servers.map((server) => ({
          id: `@@mcp_${server.name}`,
          name: server.name,
          description: `${server.tools?.length || 0} tools available`,
        })),
      });
    return categories;
  },
};
