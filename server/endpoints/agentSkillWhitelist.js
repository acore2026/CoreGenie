const { AgentSkillWhitelist } = require("../models/agentSkillWhitelist.ts");
const { reqBody, userFromSession } = require("../utils/http/index.ts");
const { validatedRequest } = require("../utils/middleware/validatedRequest.ts");
const {
  flexUserRoleValid,
  ROLES,
} = require("../utils/middleware/multiUserProtected.ts");

function agentSkillWhitelistEndpoints(app) {
  if (!app) return;

  app.get(
    "/agent-skills/filesystem-agent/is-available",
    [validatedRequest],
    async (_request, response) => {
      try {
        const filesystemTool =
          require("../services/workspaceFiles/manager.ts").filesystem;
        return response
          .status(200)
          .json({ available: filesystemTool.isToolAvailable() });
      } catch (e) {
        console.error(e);
        return response
          .status(500)
          .json({ available: false, error: e.message });
      }
    }
  );

  app.get(
    "/agent-skills/sandbox/is-available",
    [validatedRequest],
    async (_request, response) => {
      try {
        const sandbox = require("../services/sandbox/index.ts").sandbox;
        return response
          .status(200)
          .json({ available: sandbox.isToolAvailable() });
      } catch (e) {
        console.error(e);
        return response
          .status(500)
          .json({ available: false, error: e.message });
      }
    }
  );

  app.get(
    "/agent-skills/create-files-agent/is-available",
    [validatedRequest],
    async (_request, response) => {
      try {
        const createFilesTool =
          require("../services/generatedFiles/index.ts").generatedFiles;
        return response
          .status(200)
          .json({ available: createFilesTool.isToolAvailable() });
      } catch (e) {
        console.error(e);
        return response
          .status(500)
          .json({ available: false, error: e.message });
      }
    }
  );

  app.post(
    "/agent-skills/whitelist/add",
    [validatedRequest, flexUserRoleValid(ROLES.all)],
    async (request, response) => {
      try {
        const { skillName } = reqBody(request);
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
        return response.status(500).json({ success: false, error: e.message });
      }
    }
  );

  app.get(
    "/agent-skills/approval-mode",
    [validatedRequest, flexUserRoleValid(ROLES.all)],
    async (_request, response) => {
      try {
        const mode = await AgentSkillWhitelist.getApprovalMode();
        return response.status(200).json({ success: true, mode });
      } catch (e) {
        console.error(e);
        return response.status(500).json({
          success: false,
          mode: AgentSkillWhitelist.APPROVAL_MODES.ALWAYS_ALLOW,
          error: e.message,
        });
      }
    }
  );

  app.post(
    "/agent-skills/approval-mode",
    [validatedRequest, flexUserRoleValid([ROLES.admin])],
    async (request, response) => {
      try {
        const { mode } = reqBody(request);
        const result = await AgentSkillWhitelist.setApprovalMode(mode);
        return response.status(result.success ? 200 : 400).json(result);
      } catch (e) {
        console.error(e);
        return response.status(500).json({ success: false, error: e.message });
      }
    }
  );
}

module.exports = { agentSkillWhitelistEndpoints };
