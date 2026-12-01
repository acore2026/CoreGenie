import { z } from "zod";
import { typedHandler } from "../../utils/http/typedHandler.ts";
import type { Request, Response, Router } from "express";
import { EventLogs } from "../../models/eventLogs.ts";
import { Invite } from "../../models/invite.ts";
import { User } from "../../models/user.ts";
import {
  validRoleSelection,
  canModifyAdmin,
  validCanModify,
} from "../../utils/helpers/admin/index.ts";
import { userFromSession } from "../../utils/http/index.ts";
import {
  strictMultiUserRoleValid,
  ROLES,
} from "../../utils/middleware/multiUserProtected.ts";
import { validatedRequest } from "../../utils/middleware/validatedRequest.ts";
import { simpleSSOLoginDisabledMiddleware } from "../../utils/middleware/simpleSSOEnabled.ts";

const createAccount = z.object({
  username: z.string(),
  password: z.string(),
  role: z.string().optional(),
  bio: z.string().optional(),
  dailyMessageLimit: z.coerce.number().nullable().optional(),
});
const updateAccount = createAccount.partial().extend({
  pfpFilename: z.string().nullable().optional(),
  systemPrompt: z.string().optional(),
  suspended: z.union([z.boolean(), z.literal(0), z.literal(1)]).optional(),
});
const idParam = z.object({ id: z.coerce.number().int().positive() });

function registerAdminUserAndInviteEndpoints(app: Router): void {
  app.get(
    "/admin/users",
    [validatedRequest, strictMultiUserRoleValid([ROLES.admin, ROLES.manager])],
    async (_request: Request, response: Response) => {
      try {
        const users = await User.where();
        response.status(200).json({ users });
      } catch (e) {
        console.error(e);
        response.sendStatus(500).end();
      }
    }
  );

  app.post(
    "/admin/users/new",
    [validatedRequest, strictMultiUserRoleValid([ROLES.admin, ROLES.manager])],
    typedHandler(
      { body: createAccount },
      async ({ raw: request, body: parsedBody }, response) => {
        try {
          const currUser = await userFromSession(request, response);
          if (!currUser) return response.sendStatus(401);
          const newUserParams = parsedBody;
          const roleValidation = validRoleSelection(currUser, newUserParams);

          if (!roleValidation.valid) {
            response
              .status(200)
              .json({ user: null, error: roleValidation.error });
            return;
          }

          const { user: newUser, error } = await User.create(newUserParams);
          if (newUser) {
            await EventLogs.logEvent(
              "user_created",
              {
                userName: newUser.username,
                createdBy: currUser.username,
              },
              currUser.id
            );
          }

          response.status(200).json({ user: newUser, error });
        } catch (e) {
          console.error(e);
          response.sendStatus(500).end();
        }
      }
    )
  );

  app.post(
    "/admin/user/:id",
    [validatedRequest, strictMultiUserRoleValid([ROLES.admin, ROLES.manager])],
    typedHandler(
      { params: idParam, body: updateAccount },
      async ({ raw: request, body: parsedBody, params }, response) => {
        try {
          const currUser = await userFromSession(request, response);
          if (!currUser) return response.sendStatus(401);
          const { id } = params;
          const updates = parsedBody;
          const user = await User.get({ id });
          if (!user) return response.sendStatus(404);

          const canModify = validCanModify(currUser, user);
          if (!canModify.valid) {
            response
              .status(200)
              .json({ success: false, error: canModify.error });
            return;
          }

          const roleValidation = validRoleSelection(currUser, updates);
          if (!roleValidation.valid) {
            response
              .status(200)
              .json({ success: false, error: roleValidation.error });
            return;
          }

          const validAdminRoleModification = await canModifyAdmin(
            user,
            updates
          );
          if (!validAdminRoleModification.valid) {
            response.status(200).json({
              success: false,
              error: validAdminRoleModification.error,
            });
            return;
          }

          const { success, error } = await User.update(id, updates);
          response.status(200).json({ success, error });
        } catch (e) {
          console.error(e);
          response.sendStatus(500).end();
        }
      }
    )
  );

  app.delete(
    "/admin/user/:id",
    [validatedRequest, strictMultiUserRoleValid([ROLES.admin, ROLES.manager])],
    typedHandler(
      { params: idParam },
      async ({ raw: request, params }, response) => {
        try {
          const currUser = await userFromSession(request, response);
          if (!currUser) return response.sendStatus(401);
          const { id } = params;
          const user = await User.get({ id });
          if (!user) return response.sendStatus(404);

          const canModify = validCanModify(currUser, user);
          if (!canModify.valid) {
            response
              .status(200)
              .json({ success: false, error: canModify.error });
            return;
          }

          await User.delete({ id: Number(id) });
          await EventLogs.logEvent(
            "user_deleted",
            {
              userName: user.username,
              deletedBy: currUser.username,
            },
            currUser.id
          );
          response.status(200).json({ success: true, error: null });
        } catch (e) {
          console.error(e);
          response.sendStatus(500).end();
        }
      }
    )
  );

  app.get(
    "/admin/invites",
    [validatedRequest, strictMultiUserRoleValid([ROLES.admin, ROLES.manager])],
    async (_request: Request, response: Response) => {
      try {
        const invites = await Invite.whereWithUsers();
        response.status(200).json({ invites });
      } catch (e) {
        console.error(e);
        response.sendStatus(500).end();
      }
    }
  );

  app.post(
    "/admin/invite/new",
    [
      validatedRequest,
      strictMultiUserRoleValid([ROLES.admin, ROLES.manager]),
      simpleSSOLoginDisabledMiddleware,
    ],
    typedHandler(
      {
        body: z
          .object({
            workspaceIds: z
              .array(z.coerce.number().int().positive())
              .optional(),
          })
          .default({}),
      },
      async ({ raw: request, body: parsedBody }, response) => {
        try {
          const user = await userFromSession(request, response);
          if (!user) return response.sendStatus(401);
          const body = parsedBody;
          const { invite, error } = await Invite.create({
            createdByUserId: user.id,
            workspaceIds: body?.workspaceIds || [],
          });

          if (invite)
            await EventLogs.logEvent(
              "invite_created",
              {
                inviteCode: invite.code,
                createdBy: response.locals?.user?.username,
              },
              response.locals?.user?.id
            );
          response.status(200).json({ invite, error });
        } catch (e) {
          console.error(e);
          response.sendStatus(500).end();
        }
      }
    )
  );

  app.delete(
    "/admin/invite/:id",
    [validatedRequest, strictMultiUserRoleValid([ROLES.admin, ROLES.manager])],
    typedHandler({ params: idParam }, async ({ params }, response) => {
      try {
        const { id } = params;
        const { success, error } = await Invite.deactivate(id);
        await EventLogs.logEvent(
          "invite_deleted",
          { deletedBy: response.locals?.user?.username },
          response.locals?.user?.id
        );
        response.status(200).json({ success, error });
      } catch (e) {
        console.error(e);
        response.sendStatus(500).end();
      }
    })
  );
}

export { registerAdminUserAndInviteEndpoints };
