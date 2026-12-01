import { z } from "zod";
import { typedHandler } from "../utils/http/typedHandler.ts";
import type { Router, Request, Response } from "express";
import { EventLogs } from "../models/eventLogs.ts";
import { Invite } from "../models/invite.ts";
import { User } from "../models/user.ts";
import { userFromSession } from "../utils/http/index.ts";
import { validatedRequest } from "../utils/middleware/validatedRequest.ts";
import { simpleSSOLoginDisabledMiddleware } from "../utils/middleware/simpleSSOEnabled.ts";
import { publicRegistrationRateLimit } from "../utils/middleware/publicRegistrationRateLimit.ts";

function inviteEndpoints(app: Router) {
  if (!app) return;

  app.get("/invite/:code", async (request: Request, response: Response) => {
    try {
      const { code } = request.params;
      const invite = await Invite.get({ code });
      if (!invite) {
        response.status(200).json({ invite: null, error: "Invite not found." });
        return;
      }

      if (!invite || !Invite.isActive(invite)) {
        response
          .status(200)
          .json({ invite: null, error: "Invite is no longer valid." });
        return;
      }

      const workspaces = await Invite.workspaceDetails(invite);
      response.status(200).json({
        invite: { code, status: "pending", workspaces },
        error: null,
      });
    } catch (e) {
      console.error(e);
      response.sendStatus(500).end();
    }
  });

  app.post(
    "/invite/:code",
    [simpleSSOLoginDisabledMiddleware, publicRegistrationRateLimit],
    typedHandler(
      {
        body: z.object({ username: z.string(), password: z.string() }),
        params: z.object({ code: z.string().min(1) }),
      },
      async ({ body: parsedBody, params: routeParams }, response) => {
        try {
          const { code } = routeParams;
          const { username, password } = parsedBody;
          const invite = await Invite.get({ code });
          if (!invite || !Invite.isActive(invite)) {
            response.status(200).json({
              success: false,
              error: "Invite not found or is invalid.",
            });
            return;
          }

          const { user, error } = await User.create({
            username,
            password,
            role: "default",
          });
          if (!user) {
            console.error("Accepting invite:", error);
            response.status(200).json({ success: false, error });
            return;
          }

          const assignment = await Invite.applyToUser(invite.id, user);
          if (!assignment.success) {
            await User.delete({ id: user.id });
            response.status(200).json({
              success: false,
              error: assignment.error || "Invite is no longer valid.",
            });
            return;
          }
          await EventLogs.logEvent(
            "invite_accepted",
            {
              username: user.username,
            },
            user.id
          );

          response.status(200).json({
            success: true,
            workspaces: await Invite.workspaceDetails(invite),
            error: null,
          });
        } catch (e) {
          console.error(e);
          response.sendStatus(500).end();
        }
      }
    )
  );

  app.post(
    "/invite/:code/join",
    [validatedRequest],
    typedHandler(
      { params: z.object({ code: z.string().min(1) }) },
      async ({ raw: request, params: routeParams }, response) => {
        try {
          const { code } = routeParams;
          const invite = await Invite.get({ code });
          if (!invite || !Invite.isActive(invite)) {
            response.status(200).json({
              success: false,
              error: "Invite not found or is invalid.",
            });
            return;
          }

          const user = await userFromSession(request, response);
          if (!user) {
            response.status(401).json({
              success: false,
              error: "Sign in before joining this workspace.",
            });
            return;
          }

          const assignment = await Invite.applyToUser(invite.id, user);
          if (!assignment.success) {
            response.status(200).json(assignment);
            return;
          }

          const workspaces = await Invite.workspaceDetails(invite);
          await EventLogs.logEvent(
            "workspace_invite_joined",
            {
              username: user.username,
              workspaceIds: workspaces.map(({ id }) => id),
            },
            user.id
          );
          response.status(200).json({ success: true, workspaces, error: null });
        } catch (e) {
          console.error(e);
          response.sendStatus(500).end();
        }
      }
    )
  );
}

export { inviteEndpoints };
