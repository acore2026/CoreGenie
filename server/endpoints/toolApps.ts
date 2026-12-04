import type { Router, Request, Response } from "express";
import { openPersonalToolStudio } from "../services/toolApps/studio.ts";
import { multiUserMode } from "../utils/http/index.ts";
import { validatedRequest } from "../utils/middleware/validatedRequest.ts";
import {
  MarketError,
  invokeTool,
  marketList,
  myTools,
  openTool,
  publishTool,
  withdrawTool,
} from "../services/toolApps/index.ts";

export function toolAppEndpoints(app: Router) {
  const handle =
    (action: (req: Request, res: Response) => Promise<unknown>) =>
    async (req: Request, res: Response) => {
      try {
        res.set("Cache-Control", "no-store");
        res.json(await action(req, res));
      } catch (e) {
        res.status(e instanceof MarketError ? e.status : 500).json({
          error: e instanceof Error ? e.message : "Tool unavailable",
          code: e instanceof MarketError ? e.code : "FAILED",
        });
      }
    };
  app.post(
    "/tool-apps/studio",
    validatedRequest,
    handle(async (_req, res) => {
      const user = res.locals.user;
      if (multiUserMode(res) && !user?.id)
        throw new MarketError(401, "请先登录。");
      const workspace = await openPersonalToolStudio(user?.id ?? null);
      return {
        workspace: {
          ...workspace,
          viewerRelation: user?.id ? "creator" : "other",
        },
      };
    })
  );
  app.get(
    "/tool-apps",
    validatedRequest,
    handle(() => marketList())
  );
  app.get(
    "/tool-apps/mine",
    validatedRequest,
    handle((_req, res) => myTools(res.locals.user ?? null))
  );
  app.get(
    "/tool-apps/:id",
    validatedRequest,
    handle((req, res) =>
      openTool(
        String(req.params.id),
        req.query.preview === "1",
        res.locals.user ?? null
      )
    )
  );
  app.post(
    "/tool-apps/:id/invoke",
    validatedRequest,
    handle((req, res) =>
      invokeTool(
        String(req.params.id),
        req.query.preview === "1",
        res.locals.user ?? null,
        req.body?.build,
        req.body?.operation,
        req.body?.input,
        req.body?.files ?? {}
      )
    )
  );
  app.post(
    "/tool-apps/:id/publish",
    validatedRequest,
    handle((req, res) =>
      publishTool(
        String(req.params.id),
        req.body?.build,
        res.locals.user ?? null
      )
    )
  );
  app.post(
    "/tool-apps/:id/withdraw",
    validatedRequest,
    handle((req, res) =>
      withdrawTool(
        String(req.params.id),
        req.body?.build,
        res.locals.user ?? null
      )
    )
  );
}
