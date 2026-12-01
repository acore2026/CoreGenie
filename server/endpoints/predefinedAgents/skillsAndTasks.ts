import { z } from "zod";
import { typedHandler } from "../../utils/http/typedHandler.ts";
import type { Request, Response, Router } from "express";
import { PredefinedAgent } from "../../models/predefinedAgent.ts";
import { PredefinedAgentSkill } from "../../models/predefinedAgentSkill.ts";
import { PredefinedQuickTask } from "../../models/predefinedQuickTask.ts";
import { validatedRequest } from "../../utils/middleware/validatedRequest.ts";
import { flexUserRoleValid } from "../../utils/middleware/multiUserProtected.ts";
import { publicSkill } from "../agentSkills.ts";
import {
  EDIT_ROLES,
  validateQuickTaskPayload,
  validateSkillPayload,
} from "./validation.ts";

function registerPredefinedSkillsAndTasksEndpoints(app: Router): void {
  app.post(
    "/admin/predefined-quick-tasks/validate",
    [validatedRequest, flexUserRoleValid(EDIT_ROLES)],
    typedHandler(
      { body: z.record(z.string(), z.unknown()) },
      async ({ body: parsedBody }, response) => {
        const { data, error } = validateQuickTaskPayload(parsedBody);
        return response
          .status(error ? 400 : 200)
          .json({ success: !error, error, definition: data?.definition });
      }
    )
  );

  app.post(
    "/admin/predefined-quick-tasks",
    [validatedRequest, flexUserRoleValid(EDIT_ROLES)],
    typedHandler(
      { body: z.record(z.string(), z.unknown()) },
      async ({ body: parsedBody }, response) => {
        const { data, error } = validateQuickTaskPayload(parsedBody);
        if (!data) return response.status(400).json({ success: false, error });
        try {
          const task = await PredefinedQuickTask.create(data);
          return response.status(200).json({ success: true, quickTask: task });
        } catch (e: unknown) {
          return response
            .status(400)
            .json({ success: false, error: (e as Error).message });
        }
      }
    )
  );

  app.put(
    "/admin/predefined-quick-tasks/:id",
    [validatedRequest, flexUserRoleValid(EDIT_ROLES)],
    typedHandler(
      {
        body: z.record(z.string(), z.unknown()),
        params: z.object({ id: z.coerce.number().int().positive() }),
      },
      async ({ body: parsedBody, params: routeParams }, response) => {
        const { data, error } = validateQuickTaskPayload(parsedBody);
        if (!data) return response.status(400).json({ success: false, error });
        try {
          const task = await PredefinedQuickTask.update(routeParams.id, data);
          return response
            .status(task ? 200 : 404)
            .json({ success: !!task, quickTask: task });
        } catch (e: unknown) {
          return response
            .status(400)
            .json({ success: false, error: (e as Error).message });
        }
      }
    )
  );

  app.post(
    "/admin/predefined-agent-skills",
    [validatedRequest, flexUserRoleValid(EDIT_ROLES)],
    typedHandler(
      {
        body: z
          .object({ skillMd: z.string().optional() })
          .catchall(z.unknown()),
      },
      async ({ body: parsedBody }, response) => {
        const body = parsedBody;
        let skill;
        let error;
        if (body.skillMd) {
          const result = await PredefinedAgentSkill.createPackage(
            { ...body, skillMd: body.skillMd },
            response.locals?.user?.id
          );
          skill = result.skill;
          error = result.error;
        } else {
          const validated = validateSkillPayload(body);
          error = validated.error;
          if (validated.data)
            skill = await PredefinedAgentSkill.create(validated.data);
        }
        if (error) return response.status(400).json({ success: false, error });
        return response.status(skill ? 200 : 500).json({
          success: !!skill,
          skill: publicSkill(skill, { includeContent: true }),
          error: skill ? null : "Unable to create skill.",
        });
      }
    )
  );

  app.put(
    "/admin/predefined-agent-skills/:id",
    [validatedRequest, flexUserRoleValid(EDIT_ROLES)],
    typedHandler(
      {
        body: z
          .object({ skillMd: z.string().optional() })
          .catchall(z.unknown()),
        params: z.object({ id: z.coerce.number().int().positive() }),
      },
      async ({ body: parsedBody, params: routeParams }, response) => {
        const body = parsedBody;
        let skill;
        let error;
        if (body.skillMd) {
          const result = await PredefinedAgentSkill.updatePackage(
            routeParams.id,
            { ...body, skillMd: body.skillMd },
            response.locals?.user?.id
          );
          skill = result.skill;
          error = result.error;
        } else {
          const validated = validateSkillPayload(body);
          error = validated.error;
          if (validated.data)
            skill = await PredefinedAgentSkill.update(
              routeParams.id,
              validated.data
            );
        }
        if (error) return response.status(400).json({ success: false, error });
        return response.status(skill ? 200 : 404).json({
          success: !!skill,
          skill: publicSkill(skill, { includeContent: true }),
          error: skill ? null : "Skill not found.",
        });
      }
    )
  );

  app.get(
    "/admin/predefined-agent-skills/:id",
    [validatedRequest, flexUserRoleValid(EDIT_ROLES)],
    async (request: Request, response: Response) => {
      const skill = await PredefinedAgentSkill.get(Number(request.params.id), {
        editor: true,
      });
      return response.status(skill ? 200 : 404).json({
        success: !!skill,
        skill: publicSkill(skill, { includeContent: true }),
        error: skill ? null : "Skill not found.",
      });
    }
  );

  app.delete(
    "/admin/predefined-agent-skills/:id",
    [validatedRequest, flexUserRoleValid(EDIT_ROLES)],
    typedHandler(
      { params: z.object({ id: z.coerce.number().int().positive() }) },
      async ({ params: routeParams }, response) => {
        const id = Number(routeParams.id);
        const agents = await PredefinedAgent.all();
        await Promise.all(
          agents
            .filter((agent) => agent !== null)
            .filter((agent) => agent.skillIds.includes(id))
            .map((agent) =>
              PredefinedAgent.update(agent.id, {
                skillIds: agent.skillIds.filter((skillId) => skillId !== id),
              })
            )
        );
        const success = await PredefinedAgentSkill.delete(id);
        return response.status(success ? 200 : 500).json({ success });
      }
    )
  );
}

export { registerPredefinedSkillsAndTasksEndpoints };
