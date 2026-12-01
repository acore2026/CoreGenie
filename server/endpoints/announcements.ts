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
import {
  flexUserRoleValid,
  ROLES,
} from "../utils/middleware/multiUserProtected.ts";
import { userFromSession } from "../utils/http/index.ts";
import { Announcement, AnnouncementError } from "../models/announcement.ts";

function announcementEndpoints(app: Router) {
  const admin = [validatedRequest, flexUserRoleValid([ROLES.admin])];
  const params = z.object({ id: z.string().min(1) });
  const body = z.object({
    title: z.string(),
    content: z.string(),
    startsAt: z.string().nullish(),
    expiresAt: z.string().nullish(),
  });
  const handler = <B, Q, P>(
    schemas: TypedHandlerSchemas<B, Q, P>,
    action: (
      ctx: TypedRequest<B, Q, P>,
      userId: number | null
    ) => Promise<unknown>
  ) =>
    typedHandler(schemas, async (ctx, response) => {
      response.set("Cache-Control", "no-store");
      try {
        const user = await userFromSession(ctx.raw, response);
        if (response.locals.multiUserMode && !user?.id)
          return response.sendStatus(401);
        return response.json(await action(ctx, user?.id ?? null));
      } catch (error) {
        if (error instanceof AnnouncementError)
          return response
            .status(error.status)
            .json({ error: errorMessage(error) });
        if (record(error) && (error.code === "P2025" || error.code === "P2003"))
          return response.status(404).json({ error: "公告不存在或已删除。" });
        console.error("[Announcements] Request failed:", errorMessage(error));
        return response
          .status(500)
          .json({ error: "公告操作失败，请稍后重试。" });
      }
    });
  app.get(
    "/announcements",
    [validatedRequest],
    handler({}, async (_, userId) => ({
      announcements: await Announcement.list(userId),
    }))
  );
  app.post(
    "/announcements/:id/read",
    [validatedRequest],
    handler({ params }, async (req, userId) =>
      Announcement.markRead(req.params.id, userId)
    )
  );
  app.get(
    "/admin/announcements",
    admin,
    handler({}, async (_, userId) => ({
      announcements: await Announcement.list(userId, { admin: true }),
    }))
  );
  app.post(
    "/admin/announcements",
    admin,
    handler({ body }, async (req) => ({
      announcement: await Announcement.create(req.body),
    }))
  );
  app.put(
    "/admin/announcements/:id",
    admin,
    handler({ body, params }, async (req) => ({
      announcement: await Announcement.update(req.params.id, req.body),
    }))
  );
  app.delete(
    "/admin/announcements/:id",
    admin,
    handler({ params }, async (req) => {
      await Announcement.delete(req.params.id);
      return { success: true };
    })
  );
}

export { announcementEndpoints };
