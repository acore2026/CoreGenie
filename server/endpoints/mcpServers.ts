import { z } from "zod";
import { typedHandler } from "../utils/http/typedHandler.ts";
import { errorMessage } from "../utils/errors/message.ts";
import type { Router, Request, Response } from "express";
import { MCPCompatibilityLayer } from "../utils/MCP/index.ts";
import {
  flexUserRoleValid,
  ROLES,
} from "../utils/middleware/multiUserProtected.ts";
import { validatedRequest } from "../utils/middleware/validatedRequest.ts";

function mcpServersEndpoints(app: Router) {
  if (!app) return;

  app.get(
    "/mcp-servers/force-reload",
    [validatedRequest, flexUserRoleValid([ROLES.admin])],
    async (_request: Request, response: Response) => {
      try {
        const mcp = new MCPCompatibilityLayer();
        await mcp.reloadMCPServers();
        return response.status(200).json({
          success: true,
          error: null,
          servers: await mcp.servers(),
        });
      } catch (error) {
        console.error("Error force reloading MCP servers:", error);
        return response.status(500).json({
          success: false,
          error: errorMessage(error),
          servers: [],
        });
      }
    }
  );

  app.get(
    "/mcp-servers/list",
    [validatedRequest, flexUserRoleValid([ROLES.admin])],
    async (_request: Request, response: Response) => {
      try {
        const servers = await new MCPCompatibilityLayer().servers();
        return response.status(200).json({
          success: true,
          servers,
        });
      } catch (error) {
        console.error("Error listing MCP servers:", error);
        return response.status(500).json({
          success: false,
          error: errorMessage(error),
        });
      }
    }
  );

  app.post(
    "/mcp-servers/toggle",
    [validatedRequest, flexUserRoleValid([ROLES.admin])],
    typedHandler(
      { body: z.object({ name: z.string() }) },
      async ({ body: parsedBody }, response) => {
        try {
          const { name } = parsedBody;
          const result = await new MCPCompatibilityLayer().toggleServerStatus(
            name
          );
          return response.status(200).json({
            success: result.success,
            error: result.error,
          });
        } catch (error) {
          console.error("Error toggling MCP server:", error);
          return response.status(500).json({
            success: false,
            error: errorMessage(error),
          });
        }
      }
    )
  );

  app.post(
    "/mcp-servers/delete",
    [validatedRequest, flexUserRoleValid([ROLES.admin])],
    typedHandler(
      { body: z.object({ name: z.string() }) },
      async ({ body: parsedBody }, response) => {
        try {
          const { name } = parsedBody;
          const result = await new MCPCompatibilityLayer().deleteServer(name);
          return response.status(200).json({
            success: result.success,
            error: result.error,
          });
        } catch (error) {
          console.error("Error deleting MCP server:", error);
          return response.status(500).json({
            success: false,
            error: errorMessage(error),
          });
        }
      }
    )
  );

  app.post(
    "/mcp-servers/toggle-tool",
    [validatedRequest, flexUserRoleValid([ROLES.admin])],
    typedHandler(
      {
        body: z.object({
          serverName: z.string(),
          toolName: z.string(),
          enabled: z.boolean(),
        }),
      },
      async ({ body: parsedBody }, response) => {
        try {
          const { serverName, toolName, enabled } = parsedBody;
          const result =
            await new MCPCompatibilityLayer().toggleToolSuppression(
              serverName,
              toolName,
              enabled
            );
          return response.status(200).json({
            success: result.success,
            error: result.error,
            suppressedTools: result.suppressedTools,
          });
        } catch (error) {
          console.error("Error toggling MCP tool:", error);
          return response.status(500).json({
            success: false,
            error: errorMessage(error),
            suppressedTools: [],
          });
        }
      }
    )
  );
}

export { mcpServersEndpoints };
