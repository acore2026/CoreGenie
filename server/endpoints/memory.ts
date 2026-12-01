import { z } from "zod";
import { typedHandler } from "../utils/http/typedHandler.ts";
import type { Router, Request, Response, NextFunction } from "express";
import { Memory } from "../models/memory.ts";
import { SystemSettings } from "../models/systemSettings.ts";
import { userFromSession } from "../utils/http/index.ts";
import { validatedRequest } from "../utils/middleware/validatedRequest.ts";
import {
  flexUserRoleValid,
  ROLES,
} from "../utils/middleware/multiUserProtected.ts";
import { validWorkspaceSlug } from "../utils/middleware/validWorkspace.ts";

async function memoryFeatureEnabled(
  _req: Request,
  response: Response,
  next: NextFunction
) {
  const enabled = await SystemSettings.memoriesEnabled();
  if (!enabled)
    return response.status(403).json({ error: "Personalization is disabled." });
  next();
}

/**
 * Loads the memory by :memoryId and, in multi-user mode, scopes the query to the requester's userId.
 * A memory owned by another user returns null here and is indistinguishable from "not found" — 404 either way.
 */
async function validateMemoryOwner(
  request: Request,
  response: Response,
  next: NextFunction
) {
  try {
    const clause: { id: number; userId?: number } = {
      id: Number(request.params.memoryId),
    };
    if (response.locals.multiUserMode) {
      const user = await userFromSession(request, response);
      if (!user)
        return response.status(404).json({ error: "Memory not found." });
      clause.userId = user.id;
    }

    const memory = await Memory.get(clause);
    if (!memory)
      return response.status(404).json({ error: "Memory not found." });

    next();
  } catch (e) {
    console.error(e);
    return response.sendStatus(500);
  }
}

function memoryEndpoints(app: Router) {
  if (!app) return;

  app.get(
    "/workspaces/:slug/memories",
    [
      validatedRequest,
      flexUserRoleValid([ROLES.all]),
      memoryFeatureEnabled,
      validWorkspaceSlug,
    ],
    async (request: Request, response: Response) => {
      try {
        const user = await userFromSession(request, response);
        if (response.locals.multiUserMode && !user)
          return response.sendStatus(401);
        const workspace = response.locals.workspace;

        const [globalMemories, workspaceMemories] = await Promise.all([
          Memory.globalForUser(user?.id ?? null),
          Memory.forUserWorkspace(user?.id ?? null, workspace.id),
        ]);
        response.status(200).json({
          memories: { global: globalMemories, workspace: workspaceMemories },
        });
      } catch (e) {
        console.error(e);
        return response.sendStatus(500);
      }
    }
  );

  app.post(
    "/workspaces/:slug/memories",
    [
      validatedRequest,
      flexUserRoleValid([ROLES.all]),
      memoryFeatureEnabled,
      validWorkspaceSlug,
    ],
    typedHandler(
      {
        body: z.object({
          content: z.string(),
          scope: z.enum(["global", "workspace"]).optional(),
        }),
        params: z.object({ slug: z.string().min(1) }),
      },
      async ({ raw: request, body: parsedBody }, response) => {
        try {
          const user = await userFromSession(request, response);
          if (response.locals.multiUserMode && !user)
            return response.sendStatus(401);
          const workspace = response.locals.workspace;
          const { content, scope = "workspace" } = parsedBody;
          const { memory, message } = await Memory.create({
            userId: user?.id ?? null,
            workspaceId: scope === "global" ? null : workspace.id,
            scope,
            content: content.trim(),
          });

          if (!memory) return response.status(400).json({ error: message });
          response.status(200).json({ memory });
        } catch (e) {
          console.error(e);
          return response.sendStatus(500);
        }
      }
    )
  );

  app.put(
    "/memories/:memoryId",
    [
      validatedRequest,
      flexUserRoleValid([ROLES.all]),
      memoryFeatureEnabled,
      validateMemoryOwner,
    ],
    typedHandler(
      {
        body: z.object({ content: z.string() }),
        params: z.object({ memoryId: z.string().min(1) }),
      },
      async ({ body: parsedBody, params: routeParams }, response) => {
        try {
          const memoryId = Number(routeParams.memoryId);
          const { content } = parsedBody;
          const { memory, message } = await Memory.update(memoryId, {
            content: content.trim(),
          });

          if (!memory) return response.status(400).json({ error: message });
          response.status(200).json({ memory });
        } catch (e) {
          console.error(e);
          return response.sendStatus(500);
        }
      }
    )
  );

  app.delete(
    "/memories/:memoryId",
    [
      validatedRequest,
      flexUserRoleValid([ROLES.all]),
      memoryFeatureEnabled,
      validateMemoryOwner,
    ],
    typedHandler(
      { params: z.object({ memoryId: z.string().min(1) }) },
      async ({ params: routeParams }, response) => {
        try {
          const memoryId = Number(routeParams.memoryId);
          await Memory.delete(memoryId);
          response.status(200).json({ success: true });
        } catch (e) {
          console.error(e);
          return response.sendStatus(500);
        }
      }
    )
  );

  app.post(
    "/memories/:memoryId/promote",
    [
      validatedRequest,
      flexUserRoleValid([ROLES.all]),
      memoryFeatureEnabled,
      validateMemoryOwner,
    ],
    typedHandler(
      { params: z.object({ memoryId: z.string().min(1) }) },
      async ({ params: routeParams }, response) => {
        try {
          const memoryId = Number(routeParams.memoryId);
          const { memory, message } = await Memory.promoteToGlobal(memoryId);
          if (!memory) return response.status(400).json({ error: message });

          response.status(200).json({ memory });
        } catch (e) {
          console.error(e);
          return response.sendStatus(500);
        }
      }
    )
  );

  app.post(
    "/memories/:memoryId/demote/:slug",
    [
      validatedRequest,
      flexUserRoleValid([ROLES.all]),
      memoryFeatureEnabled,
      validateMemoryOwner,
      validWorkspaceSlug,
    ],
    typedHandler(
      {
        params: z.object({
          memoryId: z.string().min(1),
          slug: z.string().min(1),
        }),
      },
      async ({ params: routeParams }, response) => {
        try {
          const memoryId = Number(routeParams.memoryId);
          const targetWorkspace = response.locals.workspace;

          const { memory, message } = await Memory.demoteToWorkspace(
            memoryId,
            targetWorkspace.id
          );

          if (!memory) return response.status(400).json({ error: message });
          response.status(200).json({ memory });
        } catch (e) {
          console.error(e);
          return response.sendStatus(500);
        }
      }
    )
  );
}

export { memoryEndpoints };
