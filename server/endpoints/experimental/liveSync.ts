import { z } from "zod";
import { typedHandler } from "../../utils/http/typedHandler.ts";
import type { Router, Request, Response } from "express";
import { DocumentSyncQueue } from "../../models/documentSyncQueue.ts";
import { Document } from "../../models/documents.ts";
import { EventLogs } from "../../models/eventLogs.ts";
import { SystemSettings } from "../../models/systemSettings.ts";
import { featureFlagEnabled } from "../../utils/middleware/featureFlagEnabled.ts";
import {
  flexUserRoleValid,
  ROLES,
} from "../../utils/middleware/multiUserProtected.ts";
import { validWorkspaceSlug } from "../../utils/middleware/validWorkspace.ts";
import { validatedRequest } from "../../utils/middleware/validatedRequest.ts";

function liveSyncEndpoints(app: Router) {
  if (!app) return;

  app.post(
    "/experimental/toggle-live-sync",
    [validatedRequest, flexUserRoleValid([ROLES.admin])],
    typedHandler(
      { body: z.object({ updatedStatus: z.boolean().optional() }) },
      async ({ body: parsedBody }, response) => {
        try {
          const { updatedStatus = false } = parsedBody;
          const newStatus =
            SystemSettings.validations.experimental_live_file_sync(
              updatedStatus
            );
          const currentStatus =
            (await SystemSettings.get({ label: "experimental_live_file_sync" }))
              ?.value || "disabled";
          if (currentStatus === newStatus)
            return response
              .status(200)
              .json({ liveSyncEnabled: newStatus === "enabled" });

          // Already validated earlier - so can hot update.
          await SystemSettings._updateSettings({
            experimental_live_file_sync: newStatus,
          });
          if (newStatus === "enabled") {
            await EventLogs.logEvent("experimental_feature_enabled", {
              feature: "live_file_sync",
            });
            DocumentSyncQueue.bootWorkers();
          } else {
            DocumentSyncQueue.killWorkers();
          }

          response
            .status(200)
            .json({ liveSyncEnabled: newStatus === "enabled" });
        } catch (e) {
          console.error(e);
          response.status(500).end();
        }
      }
    )
  );

  app.get(
    "/experimental/live-sync/queues",
    [
      validatedRequest,
      flexUserRoleValid([ROLES.admin]),
      featureFlagEnabled(DocumentSyncQueue.featureKey),
    ],
    async (_: Request, response: Response) => {
      const queues = await DocumentSyncQueue.where(
        {},
        null,
        { createdAt: "asc" },
        {
          workspaceDoc: {
            include: {
              workspace: true,
            },
          },
        }
      );
      response.status(200).json({ queues });
    }
  );

  // Should be in workspace routes, but is here for now.
  app.post(
    "/workspace/:slug/update-watch-status",
    [
      validatedRequest,
      flexUserRoleValid([ROLES.admin, ROLES.manager]),
      validWorkspaceSlug,
      featureFlagEnabled(DocumentSyncQueue.featureKey),
    ],
    typedHandler(
      {
        body: z.object({
          docPath: z.string(),
          watchStatus: z.boolean().optional(),
        }),
        params: z.object({ slug: z.string().min(1) }),
      },
      async ({ body: parsedBody }, response) => {
        try {
          const { docPath, watchStatus = false } = parsedBody;
          const workspace = response.locals.workspace;

          const document = await Document.get({
            workspaceId: workspace.id,
            docpath: docPath,
          });
          if (!document) return response.sendStatus(404).end();

          await DocumentSyncQueue.toggleWatchStatus(document, watchStatus);
          return response.status(200).end();
        } catch (error) {
          console.error("Error processing the watch status update:", error);
          return response.status(500).end();
        }
      }
    )
  );
}

export { liveSyncEndpoints };
