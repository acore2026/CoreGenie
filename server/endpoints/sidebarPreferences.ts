import type { Router, Response } from "express";
import { z } from "zod";
import {
  typedHandler,
  type TypedRequest,
  type TypedHandlerSchemas,
} from "../utils/http/typedHandler.ts";
import { validatedRequest } from "../utils/middleware/validatedRequest.ts";
import { userFromSession } from "../utils/http/index.ts";
import { SidebarPreferences } from "../models/sidebarPreferences.ts";
import { GlobalWorkspaceGroups } from "../models/globalWorkspaceGroups.ts";

const groupSettings = z.object({
  groups: z.array(
    z.object({ id: z.string(), name: z.string(), scope: z.string() })
  ),
  assignments: z.record(z.string(), z.string()),
  collapsed: z.record(z.string(), z.boolean()),
});
const preferences = z.object({
  groups: groupSettings,
  favorites: z.object({
    workspaces: z.array(z.number().int()),
    threads: z.array(z.string()),
  }),
  imported: z.array(z.string()).optional(),
});
const globalOperation = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create"),
    scope: z.string(),
    name: z.string(),
    workspaceId: z.number().int().optional(),
  }),
  z.object({ action: z.literal("rename"), id: z.string(), name: z.string() }),
  z.object({
    action: z.literal("move"),
    id: z.string(),
    targetGroupId: z.string(),
    workspaceIds: z.array(z.number().int()),
  }),
  z.object({ action: z.literal("delete"), id: z.string() }),
]);
const operation = z.union([
  z.object({
    type: z.literal("groups"),
    before: groupSettings,
    next: groupSettings,
  }),
  z.object({ type: z.literal("import"), preferences, migrationId: z.string() }),
  z.object({
    type: z.literal("favorite"),
    kind: z.literal("workspaces"),
    id: z.number().int(),
    selected: z.boolean(),
  }),
  z.object({
    type: z.literal("favorite"),
    kind: z.literal("threads"),
    id: z.string(),
    selected: z.boolean(),
  }),
  z.intersection(
    z.object({ type: z.literal("global-group") }),
    globalOperation
  ),
]);
const invalidResponse = () => ({ error: "分组和收藏未能同步，请稍后重试。" });
function sidebarPreferenceEndpoints(app: Router) {
  type User = Awaited<ReturnType<typeof userFromSession>>;
  function handler<B>(
    schemas: TypedHandlerSchemas<B>,
    action: (
      req: TypedRequest<B>,
      user: User,
      response: Response
    ) => Promise<unknown>
  ) {
    return typedHandler(
      { ...schemas, invalidResponse },
      async (ctx, response) => {
        response.set("Cache-Control", "no-store");
        try {
          const user = await userFromSession(ctx.raw, response);
          if (response.locals.multiUserMode && !user?.id)
            return response.sendStatus(401);
          return await action(ctx, user, response);
        } catch {
          return response.status(400).json(invalidResponse());
        }
      }
    );
  }
  async function send(response: Response, personal: unknown) {
    return response.json({
      preferences: personal,
      globalGroups: (await GlobalWorkspaceGroups.read()).groups,
    });
  }
  const path = "/user/sidebar-preferences";
  app.get(
    path,
    [validatedRequest],
    handler({}, async (_, user, res) =>
      send(res, await SidebarPreferences.get(user?.id ?? null))
    )
  );
  app.post(
    path,
    [validatedRequest],
    handler({ body: preferences }, async ({ body }, user, res) =>
      send(res, await SidebarPreferences.initialize(user?.id ?? null, body))
    )
  );
  app.put(
    path,
    [validatedRequest],
    handler({ body: operation }, async ({ body }, user, res) => {
      const id = user?.id ?? null;
      if (body.type === "global-group") {
        if (res.locals.multiUserMode && user?.role !== "admin")
          return res.sendStatus(403);
        await GlobalWorkspaceGroups.change(id, body);
        return send(res, await SidebarPreferences.get(id));
      }
      return send(res, await SidebarPreferences.change(id, body));
    })
  );
}
export { sidebarPreferenceEndpoints };
