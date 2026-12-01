import { z } from "zod";
import { typedHandler } from "../utils/http/typedHandler.ts";
import { errorMessage } from "../utils/errors/message.ts";
import type { Router, Request, Response } from "express";
import { AgentSkillWhitelist } from "../models/agentSkillWhitelist.ts";
import { userFromSession } from "../utils/http/index.ts";
import { validatedRequest } from "../utils/middleware/validatedRequest.ts";
import {
  flexUserRoleValid,
  ROLES,
} from "../utils/middleware/multiUserProtected.ts";

function agentSkillWhitelistEndpoints(app: Router) {
  if (!app) return;

  app.get(
    "/agent-skills/filesystem-agent/is-available",
    [validatedRequest],
    async (_request: Request, response: Response) => {
      try {
        const { filesystem: filesystemTool } =
          await import("../services/workspaceFiles/manager.ts");
        return response
          .status(200)
          .json({ available: filesystemTool.isToolAvailable() });
      } catch (e) {
        console.error(e);
        return response
          .status(500)
          .json({ available: false, error: errorMessage(e) });
      }
    }
  );

  app.get(
    "/agent-skills/sandbox/is-available",
    [validatedRequest],
    async (_request: Request, response: Response) => {
      try {
        const { sandbox: sandbox } =
          await import("../services/sandbox/index.ts");
        return response
          .status(200)
          .json({ available: sandbox.isToolAvailable() });
      } catch (e) {
        console.error(e);
        return response
          .status(500)
          .json({ available: false, error: errorMessage(e) });
      }
    }
  );

  app.get(
    "/agent-skills/create-files-agent/is-available",
    [validatedRequest],
    async (_request: Request, response: Response) => {
      try {
        const { generatedFiles: createFilesTool } =
          await import("../services/generatedFiles/index.ts");
        return response
          .status(200)
          .json({ available: createFilesTool.isToolAvailable() });
      } catch (e) {
        console.error(e);
        return response
          .status(500)
          .json({ available: false, error: errorMessage(e) });
      }
    }
  );

  app.post(
    "/agent-skills/whitelist/add",
    [validatedRequest, flexUserRoleValid([ROLES.all])],
    typedHandler(
      { body: z.object({ skillName: z.string() }) },
      async ({ raw: request, body: parsedBody }, response) => {
        try {
          const { skillName } = parsedBody;
          if (!skillName) {
            response
              .status(400)
              .json({ success: false, error: "Missing skillName" });
            return;
          }

          const user = await userFromSession(request, response);
          if (!user && response.locals?.multiUserMode) {
            return response
              .status(401)
              .json({ success: false, error: "Unauthorized" });
          }

          const userId = user?.id || null;
          const { success, error } = await AgentSkillWhitelist.add(
            skillName,
            userId
          );
          return response.status(success ? 200 : 400).json({ success, error });
        } catch (e) {
          console.error(e);
          return response
            .status(500)
            .json({ success: false, error: errorMessage(e) });
        }
      }
    )
  );

  app.get(
    "/agent-skills/approval-mode",
    [validatedRequest, flexUserRoleValid([ROLES.all])],
    async (_request: Request, response: Response) => {
      try {
        const mode = await AgentSkillWhitelist.getApprovalMode();
        return response.status(200).json({ success: true, mode });
      } catch (e) {
        console.error(e);
        return response.status(500).json({
          success: false,
          mode: AgentSkillWhitelist.APPROVAL_MODES.ALWAYS_ALLOW,
          error: errorMessage(e),
        });
      }
    }
  );

  app.post(
    "/agent-skills/approval-mode",
    [validatedRequest, flexUserRoleValid([ROLES.admin])],
    typedHandler(
      { body: z.object({ mode: z.enum(["always_allow", "ask"]) }) },
      async ({ body: parsedBody }, response) => {
        try {
          const { mode } = parsedBody;
          const result = await AgentSkillWhitelist.setApprovalMode(mode);
          return response.status(result.success ? 200 : 400).json(result);
        } catch (e) {
          console.error(e);
          return response
            .status(500)
            .json({ success: false, error: errorMessage(e) });
        }
      }
    )
  );
}

export { agentSkillWhitelistEndpoints };
