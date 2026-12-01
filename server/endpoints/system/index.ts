import { z } from "zod";
import { typedHandler } from "../../utils/http/typedHandler.ts";
import type { Request, Response, Router } from "express";
import "../../utils/boot/environment.ts";

import { updateENV, dumpENV } from "../../utils/helpers/updateENV.ts";
import { SystemSettings } from "../../models/systemSettings.ts";
import { validatedRequest } from "../../utils/middleware/validatedRequest.ts";
import {
  flexUserRoleValid,
  ROLES,
} from "../../utils/middleware/multiUserProtected.ts";
import { registerSystemAuthEndpoints } from "./auth.ts";
import { registerSystemAssetEndpoints } from "./assets.ts";
import { registerSystemDocumentEndpoints } from "./documents.ts";
import { registerSystemLogsAndKeysEndpoints } from "./logsAndKeys.ts";
import { registerSystemPresetEndpoints } from "./presets.ts";

function systemEndpoints(app: Router) {
  if (!app) return;

  app.get("/ping", (_: Request, response: Response) => {
    response.status(200).json({ online: true });
  });

  app.get("/migrate", async (_: Request, response: Response) => {
    response.sendStatus(200);
  });

  app.get("/env-dump", async (_: Request, response: Response) => {
    if (process.env.NODE_ENV !== "production")
      return response.sendStatus(200).end();
    dumpENV();
    response.sendStatus(200).end();
  });

  app.get("/onboarding", async (_: Request, response: Response) => {
    try {
      const results = await SystemSettings.isOnboardingComplete();
      response.status(200).json({ onboardingComplete: results });
    } catch (e) {
      console.error((e as Error).message, e);
      response.sendStatus(500).end();
    }
  });

  app.post(
    "/onboarding",
    [validatedRequest],
    typedHandler({ params: z.object({}) }, async (_, response) => {
      try {
        const completed = await SystemSettings.markOnboardingComplete();
        response.sendStatus(completed ? 200 : 500).end();
      } catch (e) {
        console.error((e as Error).message, e);
        response.sendStatus(500).end();
      }
    })
  );

  app.get("/setup-complete", async (_: Request, response: Response) => {
    try {
      const results = await SystemSettings.currentSettings();
      response.status(200).json({ results });
    } catch (e) {
      console.error((e as Error).message, e);
      response.sendStatus(500).end();
    }
  });

  app.post(
    "/system/update-env",
    [validatedRequest, flexUserRoleValid([ROLES.admin])],
    typedHandler(
      { body: z.record(z.string(), z.string()) },
      async ({ body: parsedBody }, response) => {
        try {
          const body = parsedBody;
          const { newValues, error } = await updateENV(
            body,
            false,
            response?.locals?.user?.id
          );
          response.status(200).json({ newValues, error });
        } catch (e) {
          console.error((e as Error).message, e);
          response.sendStatus(500).end();
        }
      }
    )
  );

  registerSystemAuthEndpoints(app);
  registerSystemDocumentEndpoints(app);
  registerSystemAssetEndpoints(app);
  registerSystemLogsAndKeysEndpoints(app);
  registerSystemPresetEndpoints(app);
}

export { systemEndpoints };
