import { z } from "zod";
import { typedHandler } from "../../utils/http/typedHandler.ts";
import { serverRoot } from "../../utils/paths.mts";
import type { Request, Response, Router } from "express";
import path from "path";
import fs from "fs";
import { normalizePath, isWithin } from "../../utils/files/index.ts";
import { Workspace } from "../../models/workspace.ts";
import { handlePfpUpload } from "../../utils/files/multer.ts";
import { validatedRequest } from "../../utils/middleware/validatedRequest.ts";
import {
  flexUserRoleValid,
  ROLES,
} from "../../utils/middleware/multiUserProtected.ts";
import { validWorkspaceSlug } from "../../utils/middleware/validWorkspace.ts";
import {
  determineWorkspacePfpFilepath,
  fetchPfp,
} from "../../utils/files/pfp.ts";

type CachedPfp = {
  buffer: Buffer;
  mime?: string | null;
};

function registerWorkspaceAssetEndpoints(
  app: Router,
  responseCache: Map<string, CachedPfp>
): void {
  app.get(
    "/workspace/:slug/pfp",
    [validatedRequest, flexUserRoleValid([ROLES.all]), validWorkspaceSlug],
    async function (request: Request, response: Response) {
      try {
        const { slug } = request.params;
        const cachedResponse = responseCache.get(slug);

        if (cachedResponse) {
          response.writeHead(200, {
            "Content-Type": cachedResponse.mime || "image/png",
          });
          response.end(cachedResponse.buffer);
          return;
        }

        const pfpPath = await determineWorkspacePfpFilepath(slug);

        if (!pfpPath) {
          response.sendStatus(204).end();
          return;
        }

        const { found, buffer, mime } = fetchPfp(pfpPath);
        if (!found) {
          response.sendStatus(204).end();
          return;
        }

        responseCache.set(slug, { buffer, mime });

        response.writeHead(200, {
          "Content-Type": mime || "image/png",
        });
        response.end(buffer);
        return;
      } catch (error) {
        console.error("Error processing the logo request:", error);
        response.status(500).json({ message: "Internal server error" });
      }
    }
  );

  app.post(
    "/workspace/:slug/upload-pfp",
    [
      validatedRequest,
      flexUserRoleValid([ROLES.admin, ROLES.manager]),
      handlePfpUpload,
    ],
    typedHandler(
      { params: z.object({ slug: z.string().min(1) }) },
      async ({ raw: request, params: routeParams }, response) => {
        try {
          const { slug } = routeParams;
          const uploadedFileName = request.file?.filename;
          if (!uploadedFileName) {
            return response
              .status(400)
              .json({ message: "File upload failed." });
          }

          const workspaceRecord = await Workspace.get({
            slug,
          });

          if (!workspaceRecord) return response.sendStatus(404);
          const oldPfpFilename = workspaceRecord.pfpFilename;
          if (oldPfpFilename) {
            const storagePath = path.join(serverRoot, "storage/assets/pfp");
            const oldPfpPath = path.join(
              storagePath,
              normalizePath(oldPfpFilename)
            );
            if (!isWithin(path.resolve(storagePath), path.resolve(oldPfpPath)))
              throw new Error("Invalid path name");
            if (fs.existsSync(oldPfpPath)) fs.unlinkSync(oldPfpPath);
          }

          const { workspace, message } = await Workspace._update(
            workspaceRecord.id,
            {
              pfpFilename: uploadedFileName,
            }
          );

          return response.status(workspace ? 200 : 500).json({
            message: workspace
              ? "Profile picture uploaded successfully."
              : message,
          });
        } catch (error) {
          console.error("Error processing the profile picture upload:", error);
          response.status(500).json({ message: "Internal server error" });
        }
      }
    )
  );

  app.delete(
    "/workspace/:slug/remove-pfp",
    [validatedRequest, flexUserRoleValid([ROLES.admin, ROLES.manager])],
    typedHandler(
      { params: z.object({ slug: z.string().min(1) }) },
      async ({ params: routeParams }, response) => {
        try {
          const { slug } = routeParams;
          const workspaceRecord = await Workspace.get({
            slug,
          });
          if (!workspaceRecord) return response.sendStatus(404);
          const oldPfpFilename = workspaceRecord.pfpFilename;

          if (oldPfpFilename) {
            const storagePath = path.join(serverRoot, "storage/assets/pfp");
            const oldPfpPath = path.join(
              storagePath,
              normalizePath(oldPfpFilename)
            );
            if (!isWithin(path.resolve(storagePath), path.resolve(oldPfpPath)))
              throw new Error("Invalid path name");
            if (fs.existsSync(oldPfpPath)) fs.unlinkSync(oldPfpPath);
          }

          const { workspace, message } = await Workspace._update(
            workspaceRecord.id,
            {
              pfpFilename: null,
            }
          );

          responseCache.delete(slug);

          return response.status(workspace ? 200 : 500).json({
            message: workspace
              ? "Profile picture removed successfully."
              : message,
          });
        } catch (error) {
          console.error("Error processing the profile picture removal:", error);
          response.status(500).json({ message: "Internal server error" });
        }
      }
    )
  );
}

export { registerWorkspaceAssetEndpoints };
