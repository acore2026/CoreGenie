import { z } from "zod";
import { typedHandler } from "../utils/http/typedHandler.ts";
import type { Router, Request, Response } from "express";
import { validatedRequest } from "../utils/middleware/validatedRequest.ts";
import { pushNotificationService } from "../utils/PushNotifications/index.ts";

function webPushEndpoints(app: Router) {
  if (!app) return;

  app.post(
    "/web-push/subscribe",
    [validatedRequest],
    typedHandler(
      {
        body: z
          .object({
            endpoint: z.string(),
            keys: z.object({ p256dh: z.string(), auth: z.string() }),
          })
          .passthrough(),
      },
      async ({ body: parsedBody }, response) => {
        const subscription = parsedBody;
        await pushNotificationService.registerSubscription(
          response.locals.user,
          subscription
        );
        response.status(201).json({});
      }
    )
  );

  app.get(
    "/web-push/pubkey",
    [validatedRequest],
    (_request: Request, response: Response) => {
      const publicKey = pushNotificationService.publicVapidKey;
      response.status(200).json({ publicKey });
    }
  );
}

export { webPushEndpoints };
