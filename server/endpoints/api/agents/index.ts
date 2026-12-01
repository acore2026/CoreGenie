import type { Router, Request, Response, NextFunction } from "express";
import { seedBuiltinSkills } from "../../../agent-skills/seed.ts";
import { Workspace } from "../../../models/workspace.ts";
import { WorkspaceThread } from "../../../models/workspaceThread.ts";
import { PredefinedAgent } from "../../../models/predefinedAgent.ts";
import { PredefinedAgentSkill } from "../../../models/predefinedAgentSkill.ts";
import { validApiKey } from "../../../utils/middleware/validApiKey.ts";
import {
  commandRun,
  createRun,
  snapshotRun,
  streamEvents,
} from "../../agentRuns.ts";

async function loadApiConversation(
  request: Request,
  response: Response,
  next: NextFunction
) {
  const workspace = await Workspace.get({ slug: String(request.params.slug) });
  if (!workspace)
    return response.status(404).json({ error: "Workspace not found." });
  let thread = null;
  if (request.params.threadSlug) {
    thread = await WorkspaceThread.get({
      slug: String(request.params.threadSlug),
      workspace_id: workspace.id,
    });
    if (!thread)
      return response
        .status(404)
        .json({ error: "Workspace thread not found." });
  }
  response.locals.workspace = workspace;
  response.locals.thread = thread;
  next();
}

async function listAgents(_request: Request, response: Response) {
  await seedBuiltinSkills();
  const [agents, defaultAgentId] = await Promise.all([
    PredefinedAgent.all({ enabledOnly: true, rosterOnly: true }),
    PredefinedAgent.defaultId(),
  ]);
  const safeAgents = await Promise.all(
    agents
      .filter((agent) => agent !== null)
      .map(async (agent) => {
        const skills = await PredefinedAgentSkill.whereIds(
          agent.skillIds || []
        );
        return {
          id: agent.id,
          name: agent.name,
          description: agent.description,
          default: agent.id === defaultAgentId,
          runtime: agent.runtimeKey,
          skillNames: skills.map((skill) => skill.name),
          attachmentMode: agent.runtimeConfig?.attachmentMode || "parsed",
        };
      })
  );
  return response.status(200).json({ agents: safeAgents, defaultAgentId });
}

function apiAgentEndpoints(app: Router) {
  if (!app) return;
  app.get("/v1/agents", [validApiKey], listAgents);
  app.post(
    "/v1/workspace/:slug/agent-runs",
    [validApiKey, loadApiConversation],
    createRun
  );
  app.post(
    "/v1/workspace/:slug/thread/:threadSlug/agent-runs",
    [validApiKey, loadApiConversation],
    createRun
  );
  app.get("/v1/agent-runs/:runId/events", [validApiKey], streamEvents);
  app.get("/v1/agent-runs/:runId/snapshot", [validApiKey], snapshotRun);
  app.post("/v1/agent-runs/:runId/commands", [validApiKey], commandRun);
}

export { apiAgentEndpoints, listAgents, loadApiConversation };
