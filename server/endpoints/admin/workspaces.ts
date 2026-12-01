import { z } from "zod";
import { typedHandler } from "../../utils/http/typedHandler.ts";
import { withWorkspaceListRelation } from "../../models/workspaceListRelation.ts";
import type { Request, Response, Router } from "express";
import { Document } from "../../models/documents.ts";
import { DocumentVectors } from "../../models/vectors.ts";
import { Workspace } from "../../models/workspace.ts";
import { WorkspaceChats } from "../../models/workspaceChats.ts";
import { getVectorDbClass } from "../../utils/helpers/index.ts";
import { userFromSession } from "../../utils/http/index.ts";
import {
  strictMultiUserRoleValid,
  ROLES,
} from "../../utils/middleware/multiUserProtected.ts";
import { validatedRequest } from "../../utils/middleware/validatedRequest.ts";
import { workspaceDeletionProtection } from "../../utils/middleware/workspaceDeletionProtection.ts";

const idParam = z.object({ id: z.coerce.number().int().positive() });

function registerAdminWorkspaceEndpoints(app: Router): void {
  app.get(
    "/admin/workspaces",
    [validatedRequest, strictMultiUserRoleValid([ROLES.admin, ROLES.manager])],
    async (request: Request, response: Response) => {
      try {
        const workspaces = await Workspace.whereWithUsers();
        const user = await userFromSession(request, response);
        response.status(200).json({
          workspaces: await withWorkspaceListRelation(workspaces, user),
        });
      } catch (e) {
        console.error(e);
        response.sendStatus(500).end();
      }
    }
  );

  app.get(
    "/admin/workspaces/:workspaceId/users",
    [validatedRequest, strictMultiUserRoleValid([ROLES.admin, ROLES.manager])],
    async (request: Request, response: Response) => {
      try {
        const { workspaceId } = request.params;
        const users = await Workspace.workspaceUsers(Number(workspaceId));
        response.status(200).json({ users });
      } catch (e) {
        console.error(e);
        response.sendStatus(500).end();
      }
    }
  );

  app.post(
    "/admin/workspaces/new",
    [validatedRequest, strictMultiUserRoleValid([ROLES.admin, ROLES.manager])],
    typedHandler(
      { body: z.object({ name: z.string() }) },
      async ({ raw: request, body: parsedBody }, response) => {
        try {
          const user = await userFromSession(request, response);
          if (!user) return response.sendStatus(401);
          const { name } = parsedBody;
          const { workspace, message: error } = await Workspace.new(
            name,
            user.id
          );
          response.status(200).json({ workspace, error });
        } catch (e) {
          console.error(e);
          response.sendStatus(500).end();
        }
      }
    )
  );

  app.post(
    "/admin/workspaces/:workspaceId/update-users",
    [validatedRequest, strictMultiUserRoleValid([ROLES.admin, ROLES.manager])],
    typedHandler(
      {
        params: z.object({ workspaceId: z.coerce.number().int().positive() }),
        body: z.object({
          userIds: z.array(z.coerce.number().int().positive()),
        }),
      },
      async ({ body: parsedBody, params }, response) => {
        try {
          const { workspaceId } = params;
          const { userIds } = parsedBody;
          const { success, error } = await Workspace.updateUsers(
            workspaceId,
            userIds
          );
          response.status(200).json({ success, error });
        } catch (e) {
          console.error(e);
          response.sendStatus(500).end();
        }
      }
    )
  );

  app.delete(
    "/admin/workspaces/:id",
    [
      validatedRequest,
      strictMultiUserRoleValid([ROLES.admin, ROLES.manager]),
      workspaceDeletionProtection,
    ],
    typedHandler({ params: idParam }, async ({ params }, response) => {
      try {
        const { id } = params;
        const VectorDb = getVectorDbClass();
        const workspace = await Workspace.get({ id: Number(id) });
        if (!workspace) {
          response.sendStatus(404).end();
          return;
        }

        await WorkspaceChats.delete({ workspaceId: Number(workspace.id) });
        await DocumentVectors.deleteForWorkspace(Number(workspace.id));
        await Document.delete({ workspaceId: Number(workspace.id) });
        await Workspace.delete({ id: Number(workspace.id) });
        try {
          await VectorDb["delete-namespace"]({ namespace: workspace.slug });
        } catch (e: unknown) {
          console.error((e as Error).message);
        }

        response.status(200).json({ success: true, error: null });
      } catch (e) {
        console.error(e);
        response.sendStatus(500).end();
      }
    })
  );
}

export { registerAdminWorkspaceEndpoints };
