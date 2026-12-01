import { record } from "../agent-system/message.ts";
import { z } from "zod";
import { typedHandler } from "../utils/http/typedHandler.ts";
import { errorMessage } from "../utils/errors/message.ts";
import type { Router, Request, Response } from "express";
import fs from "fs/promises";
import path from "path";
import { PredefinedAgentSkill } from "../models/predefinedAgentSkill.ts";
import { validatedRequest } from "../utils/middleware/validatedRequest.ts";
import {
  flexUserRoleValid,
  ROLES,
} from "../utils/middleware/multiUserProtected.ts";
import { validWorkspaceSlug } from "../utils/middleware/validWorkspace.ts";
import { handleSkillAssetUpload } from "../utils/files/multer.ts";
import {
  listWorkspacePackages,
  packageForEditor,
  parseSkillMarkdown,
  SKILL_NAME_PATTERN,
  saveWorkspacePackage,
  workspaceSkillsRoot,
} from "../agent-skills/package.ts";

export const skillPackageSchema = z.object({
  skillMd: z.string(),
  provenance: z.record(z.string(), z.unknown()).nullish(),
  directoryName: z.string().optional(),
  deletedPaths: z.array(z.string()).optional(),
  files: z
    .array(
      z.object({
        path: z.string(),
        content: z
          .string()
          .nullish()
          .transform((value) => value ?? undefined),
        encoding: z
          .string()
          .nullish()
          .transform((value) => value ?? undefined),
      })
    )
    .optional(),
});
interface SkillSummary {
  id?: number;
  scope?: string;
  manifest?: unknown;
  name?: string;
  description?: string;
  revision?: string | null;
  sha256?: string | null;
  skillMd?: string;
  source?: string;
  instructions?: string;
  body?: string;
  files?: unknown;
  valid?: boolean;
  warnings?: unknown;
  errors?: unknown;
  lastUpdatedAt?: Date | null;
}
function publicSkill(
  skill: SkillSummary | null | undefined,
  { includeContent = false } = {}
) {
  if (!skill) return null;
  const manifest = record(skill.manifest) ? skill.manifest : {};
  return {
    id: skill.id || null,
    scope: skill.scope,
    name: manifest.name || skill.name,
    description: manifest.description || skill.description || "",
    revision: skill.revision || skill.sha256 || null,
    manifest: skill.manifest || {},
    skillMd: includeContent ? skill.skillMd || skill.source : undefined,
    instructions: includeContent
      ? (skill.instructions ?? skill.body)
      : undefined,
    files: (Array.isArray(skill.files) ? skill.files.filter(record) : []).map(
      (file) => ({
        path: file.path,
        size: file.size,
        text: file.text,
        sha256: file.sha256,
        ...(includeContent && file.content != null
          ? { content: file.content, encoding: file.encoding }
          : {}),
      })
    ),
    valid: skill.valid !== false,
    warnings: skill.warnings || [],
    errors: skill.errors || [],
    lastUpdatedAt: skill.lastUpdatedAt || null,
  };
}

async function globalNameCollision(name: string) {
  const skills = await PredefinedAgentSkill.all();
  return skills.some((skill) => skill.name === name);
}

function workspaceSkillEndpoints(app: Router) {
  if (!app) return;
  const workspaceMiddleware = [
    validatedRequest,
    flexUserRoleValid([ROLES.all]),
    validWorkspaceSlug,
  ];

  app.post(
    "/admin/predefined-agent-skills/:id/file",
    [
      validatedRequest,
      flexUserRoleValid([ROLES.admin]),
      handleSkillAssetUpload,
    ],
    typedHandler(
      {
        body: z.object({ path: z.string() }),
        params: z.object({ id: z.coerce.number().int().positive() }),
      },
      async (
        { raw: request, body: parsedBody, params: routeParams },
        response
      ) => {
        if (!request.file || !parsedBody?.path)
          return response.status(400).json({
            success: false,
            error: "File and package path are required.",
          });
        const current = await PredefinedAgentSkill.get(routeParams.id, {
          editor: true,
        });
        if (!current)
          return response
            .status(404)
            .json({ success: false, error: "Skill not found." });
        const result = await PredefinedAgentSkill.updatePackage(
          routeParams.id,
          {
            skillMd: current.skillMd,
            files: [
              {
                path: parsedBody.path,
                content: request.file.buffer.toString("base64"),
                encoding: "base64",
              },
            ],
          },
          response.locals?.user?.id
        );
        return response.status(result.skill ? 200 : 400).json({
          success: !!result.skill,
          skill: publicSkill(result.skill, { includeContent: true }),
          error: result.error,
        });
      }
    )
  );

  app.post(
    "/agent-skills/validate",
    [validatedRequest, flexUserRoleValid([ROLES.all])],
    typedHandler(
      { body: z.object({ skillMd: z.string() }) },
      async ({ body: parsedBody }, response) => {
        const result = parseSkillMarkdown(parsedBody?.skillMd);
        return response.status(result.valid ? 200 : 400).json({
          success: result.valid,
          manifest: result.manifest,
          warnings: result.warnings,
          errors: result.errors,
        });
      }
    )
  );

  app.get(
    "/workspace/:slug/agent-skills",
    workspaceMiddleware,
    async (_request: Request, response: Response) => {
      const packages = await listWorkspacePackages(
        response.locals.workspace.id
      );
      const globalNames = new Set(
        (await PredefinedAgentSkill.all()).map((skill) => skill.name)
      );
      const skills = packages.map((skill) => {
        if (globalNames.has(skill.manifest.name)) {
          skill.valid = false;
          skill.errors = [
            ...skill.errors,
            `Workspace skill conflicts with global skill "${skill.manifest.name}".`,
          ];
        }
        return publicSkill(skill);
      });
      return response.status(200).json({ success: true, skills });
    }
  );

  app.get(
    "/workspace/:slug/agent-skills/:name",
    workspaceMiddleware,
    async (request: Request, response: Response) => {
      if (!SKILL_NAME_PATTERN.test(request.params.name))
        return response
          .status(400)
          .json({ success: false, error: "Invalid skill name." });
      try {
        const root = path.join(
          workspaceSkillsRoot(response.locals.workspace.id),
          request.params.name
        );
        const skill = await packageForEditor(root, {
          directoryName: request.params.name,
        });
        return response.status(200).json({
          success: true,
          skill: publicSkill(
            { ...skill, scope: "workspace" },
            { includeContent: true }
          ),
        });
      } catch (error) {
        return response
          .status(404)
          .json({ success: false, error: errorMessage(error) });
      }
    }
  );

  app.post(
    "/workspace/:slug/agent-skills",
    workspaceMiddleware,
    typedHandler(
      {
        body: skillPackageSchema.extend({ previousName: z.string().nullish() }),
        params: z.object({ slug: z.string().min(1) }),
      },
      async ({ body: parsedBody }, response) => {
        const parsed = parseSkillMarkdown(parsedBody?.skillMd);
        if (!parsed.valid || !parsed.manifest)
          return response.status(400).json({
            success: false,
            error: parsed.errors.join(" "),
            errors: parsed.errors,
            warnings: parsed.warnings,
          });
        if (await globalNameCollision(parsed.manifest.name))
          return response.status(409).json({
            success: false,
            error: `Workspace skill conflicts with global skill "${parsed.manifest.name}".`,
          });
        try {
          const skill = await saveWorkspacePackage(
            response.locals.workspace.id,
            parsedBody,
            parsedBody?.previousName || null
          );
          return response.status(200).json({
            success: true,
            skill: publicSkill(
              { ...skill, scope: "workspace" },
              { includeContent: true }
            ),
          });
        } catch (error) {
          return response
            .status(400)
            .json({ success: false, error: errorMessage(error) });
        }
      }
    )
  );

  app.delete(
    "/workspace/:slug/agent-skills/:name",
    workspaceMiddleware,
    typedHandler(
      {
        params: z.object({ slug: z.string().min(1), name: z.string().min(1) }),
      },
      async ({ params: routeParams }, response) => {
        if (!SKILL_NAME_PATTERN.test(routeParams.name))
          return response
            .status(400)
            .json({ success: false, error: "Invalid skill name." });
        const root = workspaceSkillsRoot(response.locals.workspace.id);
        const target = path.join(root, routeParams.name);
        if (path.dirname(target) !== root)
          return response
            .status(400)
            .json({ success: false, error: "Invalid skill name." });
        await fs.rm(target, { recursive: true, force: true });
        return response.status(200).json({ success: true });
      }
    )
  );

  app.post(
    "/workspace/:slug/agent-skills/:name/file",
    [...workspaceMiddleware, handleSkillAssetUpload],
    typedHandler(
      {
        body: z.object({ path: z.string() }),
        params: z.object({ slug: z.string().min(1), name: z.string().min(1) }),
      },
      async (
        { raw: request, body: parsedBody, params: routeParams },
        response
      ) => {
        if (!SKILL_NAME_PATTERN.test(routeParams.name))
          return response
            .status(400)
            .json({ success: false, error: "Invalid skill name." });
        if (!request.file || !parsedBody?.path)
          return response.status(400).json({
            success: false,
            error: "File and package path are required.",
          });
        try {
          const root = path.join(
            workspaceSkillsRoot(response.locals.workspace.id),
            routeParams.name
          );
          const current = await packageForEditor(root, {
            directoryName: routeParams.name,
          });
          const skill = await saveWorkspacePackage(
            response.locals.workspace.id,
            {
              skillMd: current.source,
              files: [
                {
                  path: parsedBody.path,
                  content: request.file.buffer.toString("base64"),
                  encoding: "base64",
                },
              ],
            },
            routeParams.name
          );
          return response.status(200).json({
            success: true,
            skill: publicSkill(
              { ...skill, scope: "workspace" },
              { includeContent: true }
            ),
          });
        } catch (error) {
          return response
            .status(400)
            .json({ success: false, error: errorMessage(error) });
        }
      }
    )
  );
}

export { publicSkill, workspaceSkillEndpoints };
