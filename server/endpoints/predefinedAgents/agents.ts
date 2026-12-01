import { DisplayOrder } from "../../models/displayOrder.ts";
import { seedBuiltinSkills } from "../../agent-skills/seed.ts";
import { enabled as configSyncEnabled } from "../../config-sync/index.ts";
import type { Request, Response, Router } from "express";
import fs from "fs";
import path from "path";
import { z } from "zod";
import { getType, getExtension } from "mime";
import { v4 } from "uuid";
import { PredefinedAgent } from "../../models/predefinedAgent.ts";
import { PredefinedAgentSkill } from "../../models/predefinedAgentSkill.ts";
import { PredefinedQuickTask } from "../../models/predefinedQuickTask.ts";
import { typedHandler } from "../../utils/http/typedHandler.ts";
import { validatedRequest } from "../../utils/middleware/validatedRequest.ts";
import {
  flexUserRoleValid,
  ROLES,
} from "../../utils/middleware/multiUserProtected.ts";
import { handleAgentIconUpload } from "../../utils/files/multer.ts";
import { ModelCapability } from "../../models/modelCapability.ts";
import { runtimeOptions } from "../../agent-system/runtimes/registry.ts";
import { publicSkill } from "../agentSkills.js";
import {
  EDIT_ROLES,
  activeToolOptions,
  hasValidImageSignature,
  iconDirectory,
  iconPath,
  validateAgentPayload,
} from "./validation.ts";

const modelCapabilityBodySchema = z
  .object({
    provider: z
      .string()
      .trim()
      .min(1, "Provider and model are required.")
      .max(120),
    model: z
      .string()
      .trim()
      .min(1, "Provider and model are required.")
      .max(300),
  })
  .passthrough();

function registerPredefinedAgentCoreEndpoints(app: Router): void {
  app.post(
    "/admin/display-order/:kind",
    [validatedRequest, flexUserRoleValid(EDIT_ROLES)],
    typedHandler(
      {
        body: z.object({
          ids: z.array(z.number().int().positive()).optional(),
        }),
        params: z.object({ kind: z.string() }),
      },
      async ({ body: parsedBody, params: routeParams }, response) => {
        if (routeParams.kind !== "agents" && routeParams.kind !== "quick-tasks")
          return response.sendStatus(404);
        try {
          if (!parsedBody.ids) throw new Error("显示顺序无效，请刷新后重试。");
          await DisplayOrder.save(routeParams.kind, parsedBody.ids);
          return response.json({ success: true });
        } catch (error: unknown) {
          return response
            .status(400)
            .json({ success: false, error: (error as Error).message });
        }
      }
    )
  );

  app.get(
    "/predefined-agents",
    [validatedRequest, flexUserRoleValid([ROLES.all])],
    async (_request: Request, response: Response) => {
      await seedBuiltinSkills();
      const [agents, defaultAgentId] = await Promise.all([
        PredefinedAgent.all({ enabledOnly: true, rosterOnly: true }),
        PredefinedAgent.defaultId(),
      ]);
      return response.status(200).json({
        agents: agents
          .filter((agent) => agent !== null)
          .map(
            ({
              id,
              name,
              description,
              welcomeMessage,
              examplePrompts,
              wizard,
              iconUrl,
              enabled,
              showInRoster,
              isBuiltinDefault,
              runtimeKey,
              runtimeConfig,
            }) => ({
              id,
              name,
              description,
              welcomeMessage,
              examplePrompts,
              wizard,
              iconUrl,
              enabled,
              showInRoster,
              isBuiltinDefault,
              runtimeKey,
              attachmentMode: runtimeConfig?.attachmentMode || "parsed",
            })
          ),
        defaultAgentId,
      });
    }
  );

  app.get(
    "/admin/predefined-agents",
    [validatedRequest, flexUserRoleValid(EDIT_ROLES)],
    async (_request: Request, response: Response) => {
      await seedBuiltinSkills();
      await ModelCapability.seedBuiltins();
      const [
        agents,
        skills,
        quickTasks,
        tools,
        defaultAgentId,
        modelCapabilities,
      ] = await Promise.all([
        PredefinedAgent.all(),
        PredefinedAgentSkill.all(),
        PredefinedQuickTask.all({ includeArchived: true }),
        activeToolOptions(),
        PredefinedAgent.defaultId(),
        ModelCapability.list(),
      ]);
      return response.status(200).json({
        agents,
        skills: skills.map((skill) => publicSkill(skill)),
        quickTasks,
        tools,
        runtimes: runtimeOptions(),
        defaultAgentId,
        modelCapabilities,
      });
    }
  );

  app.get(
    "/admin/model-capabilities",
    [validatedRequest, flexUserRoleValid(EDIT_ROLES)],
    async (_request: Request, response: Response) => {
      await ModelCapability.seedBuiltins();
      return response.status(200).json({
        modelCapabilities: await ModelCapability.list(),
      });
    }
  );

  app.put(
    "/admin/model-capabilities",
    [validatedRequest, flexUserRoleValid(EDIT_ROLES)],
    typedHandler(
      { body: modelCapabilityBodySchema },
      async ({ body }, response) => {
        const capability = await ModelCapability.upsert(
          body,
          response.locals?.user?.id
        );
        return response.status(200).json({ success: true, capability });
      }
    )
  );

  app.post(
    "/admin/predefined-agents",
    [validatedRequest, flexUserRoleValid(EDIT_ROLES)],
    typedHandler(
      { body: z.record(z.string(), z.unknown()) },
      async ({ body: parsedBody }, response) => {
        const { data, error } = validateAgentPayload(parsedBody);
        if (!data) return response.status(400).json({ success: false, error });
        let agent;
        try {
          agent = await PredefinedAgent.create(data);
        } catch (err: unknown) {
          return response
            .status(400)
            .json({ success: false, error: (err as Error).message });
        }
        return response.status(agent ? 200 : 500).json({
          success: !!agent,
          agent,
          error: agent ? null : "Unable to create agent.",
        });
      }
    )
  );

  app.put(
    "/admin/predefined-agents/:id",
    [validatedRequest, flexUserRoleValid(EDIT_ROLES)],
    typedHandler(
      {
        body: z.record(z.string(), z.unknown()),
        params: z.object({ id: z.coerce.number().int().positive() }),
      },
      async ({ body: parsedBody, params: routeParams }, response) => {
        const { data, error } = validateAgentPayload(parsedBody);
        if (!data) return response.status(400).json({ success: false, error });
        const current = await PredefinedAgent.get(routeParams.id);
        if (!current)
          return response
            .status(404)
            .json({ success: false, error: "Agent not found." });
        let agent;
        try {
          agent = await PredefinedAgent.update(routeParams.id, data);
        } catch (err: unknown) {
          return response
            .status(400)
            .json({ success: false, error: (err as Error).message });
        }
        return response.status(agent ? 200 : 404).json({
          success: !!agent,
          agent,
          error: agent ? null : "Agent not found.",
        });
      }
    )
  );

  app.delete(
    "/admin/predefined-agents/:id",
    [validatedRequest, flexUserRoleValid(EDIT_ROLES)],
    typedHandler(
      { params: z.object({ id: z.coerce.number().int().positive() }) },
      async ({ params: routeParams }, response) => {
        const agent = await PredefinedAgent.get(routeParams.id);
        if (!agent) return response.status(404).json({ success: false });
        if (agent.isBuiltinDefault)
          return response.status(400).json({
            success: false,
            error: "The built-in general-purpose Agent cannot be deleted.",
          });
        if (agent.id === (await PredefinedAgent.defaultId()))
          return response.status(400).json({
            success: false,
            error:
              "Choose another global default Agent before deleting this one.",
          });
        if (agent.iconFilename && !configSyncEnabled()) {
          const target = iconPath(agent.iconFilename);
          if (target && fs.existsSync(target)) fs.unlinkSync(target);
        }
        const success = await PredefinedAgent.delete(agent.id);
        return response.status(success ? 200 : 500).json({ success });
      }
    )
  );

  app.post(
    "/admin/predefined-agents/default",
    [validatedRequest, flexUserRoleValid(EDIT_ROLES)],
    typedHandler(
      {
        body: z.object({
          agentId: z.coerce.number().int().positive(),
        }),
      },
      async ({ body: parsedBody }, response) => {
        const { agentId } = parsedBody;
        const success = await PredefinedAgent.setDefault(agentId);
        return response.status(success ? 200 : 400).json({
          success,
          defaultAgentId: success ? Number(agentId) : null,
          error: success
            ? null
            : "The general-purpose Agent must be enabled and available.",
        });
      }
    )
  );

  app.post(
    "/admin/predefined-agents/:id/icon",
    [validatedRequest, flexUserRoleValid(EDIT_ROLES), handleAgentIconUpload],
    typedHandler(
      { params: z.object({ id: z.coerce.number().int().positive() }) },
      async ({ raw: request, params: routeParams }, response) => {
        const agent = await PredefinedAgent.get(routeParams.id);
        if (!agent || !request.file)
          return response
            .status(400)
            .json({ success: false, error: "Missing icon." });
        if (!hasValidImageSignature(request.file))
          return response.status(400).json({
            success: false,
            error: "Uploaded file is not a valid supported image.",
          });

        const ext = getExtension(request.file.mimetype) || "png";
        const filename = `${v4()}.${ext}`;
        const directory = iconDirectory();
        fs.mkdirSync(directory, { recursive: true });
        fs.writeFileSync(path.join(directory, filename), request.file.buffer);
        if (agent.iconFilename) {
          const oldTarget = iconPath(agent.iconFilename);
          if (oldTarget && fs.existsSync(oldTarget)) fs.unlinkSync(oldTarget);
        }
        const updated = await PredefinedAgent.update(agent.id, {
          iconFilename: filename,
        });
        return response.status(updated ? 200 : 500).json({
          success: !!updated,
          agent: updated,
        });
      }
    )
  );

  app.get(
    "/predefined-agents/:id/icon",
    async (request: Request, response: Response) => {
      const agent = await PredefinedAgent.get(Number(request.params.id));
      const target = agent?.iconFilename ? iconPath(agent.iconFilename) : null;
      if (!target || !fs.existsSync(target)) return response.sendStatus(404);
      response.setHeader("Content-Type", getType(target) || "image/png");
      response.setHeader("Cache-Control", "public, max-age=86400");
      return response.sendFile(target);
    }
  );
}

export { registerPredefinedAgentCoreEndpoints };
