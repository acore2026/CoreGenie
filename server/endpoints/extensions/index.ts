import { z } from "zod";
import { typedHandler } from "../../utils/http/typedHandler.ts";
import type { Router } from "express";
import { CollectorApi } from "../../utils/collectorApi/index.ts";
import {
  flexUserRoleValid,
  ROLES,
} from "../../utils/middleware/multiUserProtected.ts";
import { validatedRequest } from "../../utils/middleware/validatedRequest.ts";

function extensionEndpoints(app: Router) {
  if (!app) return;

  app.post(
    "/ext/github/branches",
    [validatedRequest, flexUserRoleValid([ROLES.admin, ROLES.manager])],
    typedHandler(
      {
        body: z.object({ repo: z.string(), accessToken: z.string().nullish() }),
      },
      async ({ body: parsedBody }, response) => {
        try {
          const responseFromProcessor =
            await new CollectorApi().forwardExtensionRequest({
              endpoint: "/ext/github-repo/branches",
              body: parsedBody,
            });
          response.status(200).json(responseFromProcessor);
        } catch (e) {
          console.error(e);
          response.sendStatus(500).end();
        }
      }
    )
  );

  app.post(
    "/ext/github/repo",
    [validatedRequest, flexUserRoleValid([ROLES.admin, ROLES.manager])],
    typedHandler(
      {
        body: z.object({
          repo: z.string(),
          accessToken: z.string().nullish(),
          branch: z.string().nullish(),
          ignorePaths: z.array(z.string()).optional(),
        }),
      },
      async ({ body: parsedBody }, response) => {
        try {
          const responseFromProcessor =
            await new CollectorApi().forwardExtensionRequest({
              endpoint: "/ext/github-repo",
              body: parsedBody,
            });
          response.status(200).json(responseFromProcessor);
        } catch (e) {
          console.error(e);
          response.sendStatus(500).end();
        }
      }
    )
  );
}

export { extensionEndpoints };
