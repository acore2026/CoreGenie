import { readFile } from "node:fs/promises";
import path from "node:path";
import { serverRoot } from "../utils/paths.mts";
import { skillPackageSchema } from "./agentSkills.ts";
import {
  typedHandler,
  type TypedRequest,
  type TypedHandlerSchemas,
} from "../utils/http/typedHandler.ts";
import { record } from "../agent-system/message.ts";
import { z } from "zod";
import { errorMessage } from "../utils/errors/message.ts";
import type { Router } from "express";
import { validatedRequest } from "../utils/middleware/validatedRequest.ts";
import { PersonalAgentSkill } from "../models/personalAgentSkill.ts";
import { publicSkill } from "./agentSkills.ts";

function present(
  skill:
    | Awaited<ReturnType<typeof PersonalAgentSkill.get>>
    | Awaited<ReturnType<typeof PersonalAgentSkill.list>>[number]
) {
  return {
    ...publicSkill(skill, { includeContent: true }),
    id: skill.id,
    name: skill.name,
    description: skill.description,
    owner: skill.owner,
    isOwner: skill.isOwner,
    isShared: skill.isShared,
    enabled: skill.enabled,
    revision: skill.revision,
  };
}
function personalSkillEndpoints(app: Router) {
  const params = z.object({ id: z.coerce.number().int().positive() });
  const body = skillPackageSchema.extend({
    revision: z.string().optional(),
    isShared: z.boolean().optional(),
  });
  const route = <B, Q, P>(
    method: "get" | "post" | "put" | "patch" | "delete",
    path: string,
    schemas: TypedHandlerSchemas<B, Q, P>,
    handler: (ctx: TypedRequest<B, Q, P>, uid: number) => Promise<object>
  ) =>
    app[method](
      path,
      [validatedRequest],
      typedHandler(schemas, async (req, res) => {
        const uid = res.locals?.user?.id;
        if (!Number.isSafeInteger(uid) || uid < 1)
          return res
            .status(401)
            .json({ success: false, error: "请登录个人账号后使用 Skill。" });
        try {
          const result = await handler(req, uid);
          return res.json({ success: true, ...result });
        } catch (error) {
          const status =
            record(error) && typeof error.status === "number"
              ? error.status
              : record(error) && error.code === "P2002"
                ? 409
                : 400;
          return res.status(status).json({
            success: false,
            error:
              record(error) && error.status
                ? errorMessage(error)
                : "操作失败，请检查 Skill 内容后重试。",
          });
        }
      })
    );
  route(
    "get",
    "/personal-skills",
    {
      query: z.object({
        view: z.enum(["mine", "shared", "enabled"]).optional(),
      }),
    },
    async (req, uid) => {
      const view = req.query.view || "mine";
      return {
        skills: (await PersonalAgentSkill.list(uid, view)).map(present),
        template: JSON.parse(
          await readFile(
            path.resolve(
              serverRoot,
              "../agent-config/personal-skill-template.json"
            ),
            "utf8"
          )
        ).skillMd,
      };
    }
  );
  route("get", "/personal-skills/:id", { params }, async (req, uid) => ({
    skill: present(await PersonalAgentSkill.get(req.params.id, uid)),
  }));
  route("post", "/personal-skills", { body }, async (req, uid) => ({
    skill: present(await PersonalAgentSkill.save(uid, null, req.body)),
  }));
  route("put", "/personal-skills/:id", { params, body }, async (req, uid) => ({
    skill: present(await PersonalAgentSkill.save(uid, req.params.id, req.body)),
  }));
  route(
    "patch",
    "/personal-skills/:id/sharing",
    { params, body: z.object({ isShared: z.boolean() }) },
    async (req, uid) => {
      await PersonalAgentSkill.share(req.params.id, uid, req.body?.isShared);
      return {};
    }
  );
  route(
    "put",
    "/personal-skills/:id/enabled",
    { params, body: z.object({ enabled: z.boolean() }) },
    async (req, uid) => {
      await PersonalAgentSkill.enable(req.params.id, uid, req.body?.enabled);
      return {};
    }
  );
  route("delete", "/personal-skills/:id", { params }, async (req, uid) => {
    await PersonalAgentSkill.remove(req.params.id, uid);
    return {};
  });
}
export { personalSkillEndpoints };
