import { z } from "zod";
import { typedHandler } from "../../utils/http/typedHandler.ts";
import { serverRoot } from "../../utils/paths.mts";
import type { Request, Response, Router } from "express";
import fs from "fs";
import path from "path";
import { normalizePath, isWithin } from "../../utils/files/index.ts";
import { userFromSession } from "../../utils/http/index.ts";
import {
  handleAssetUpload,
  handlePfpUpload,
} from "../../utils/files/multer.ts";
import { SystemSettings } from "../../models/systemSettings.ts";
import { User } from "../../models/user.ts";
import { validatedRequest } from "../../utils/middleware/validatedRequest.ts";
import {
  flexUserRoleValid,
  ROLES,
} from "../../utils/middleware/multiUserProtected.ts";
import {
  getDefaultFilename,
  determineLogoFilepath,
  fetchLogo,
  validFilename,
  renameLogoFile,
  removeCustomLogo,
  LOGO_FILENAME,
  isDefaultFilename,
} from "../../utils/files/logo.ts";
import { fetchPfp, determinePfpFilepath } from "../../utils/files/pfp.ts";

function registerSystemAssetEndpoints(app: Router) {
  app.get(
    "/system/logo",
    async function (request: Request, response: Response) {
      try {
        const darkMode =
          !request?.query?.theme || request?.query?.theme === "default";
        const defaultFilename = getDefaultFilename(darkMode);
        const logoPath = await determineLogoFilepath(defaultFilename);
        const { found, buffer, size, mime } = fetchLogo(logoPath);

        if (!found) {
          response.sendStatus(204).end();
          return;
        }

        const currentLogoFilename = await SystemSettings.currentLogoFilename();
        response.writeHead(200, {
          "Access-Control-Expose-Headers":
            "Content-Disposition,X-Is-Custom-Logo,Content-Type,Content-Length",
          "Content-Type": mime || "image/png",
          "Content-Disposition": `attachment; filename=${path.basename(
            logoPath
          )}`,
          "Content-Length": size,
          "X-Is-Custom-Logo": String(
            currentLogoFilename !== null &&
              currentLogoFilename !== defaultFilename &&
              !isDefaultFilename(currentLogoFilename)
          ),
        });
        response.end(buffer);
        return;
      } catch (error) {
        console.error("Error processing the logo request:", error);
        response.status(500).json({ message: "Internal server error" });
      }
    }
  );

  app.get(
    "/system/footer-data",
    [validatedRequest],
    async (_: Request, response: Response) => {
      try {
        const footerData =
          (await SystemSettings.get({ label: "footer_data" }))?.value ??
          JSON.stringify([]);
        response.status(200).json({ footerData });
      } catch (error) {
        console.error("Error fetching footer data:", error);
        response.status(500).json({ message: "Internal server error" });
      }
    }
  );

  app.get(
    "/system/support-email",
    [validatedRequest],
    async (_: Request, response: Response) => {
      try {
        const supportEmail =
          (
            await SystemSettings.get({
              label: "support_email",
            })
          )?.value ?? null;
        response.status(200).json({ supportEmail });
      } catch (error) {
        console.error("Error fetching support email:", error);
        response.status(500).json({ message: "Internal server error" });
      }
    }
  );

  app.get("/system/custom-app-name", async (_: Request, response: Response) => {
    try {
      const customAppName =
        (
          await SystemSettings.get({
            label: "custom_app_name",
          })
        )?.value ?? null;
      response.status(200).json({ customAppName });
    } catch (error) {
      console.error("Error fetching custom app name:", error);
      response.status(500).json({ message: "Internal server error" });
    }
  });

  app.get(
    "/system/pfp/:id",
    [validatedRequest, flexUserRoleValid([ROLES.all])],
    async function (request: Request, response: Response) {
      try {
        const { id } = request.params;
        if (response.locals?.user?.id !== Number(id))
          return response.sendStatus(204).end();

        const pfpPath = await determinePfpFilepath(Number(id));
        if (!pfpPath) return response.sendStatus(204).end();

        const { found, buffer, size, mime } = fetchPfp(pfpPath);
        if (!found) return response.sendStatus(204).end();

        response.writeHead(200, {
          "Content-Type": mime || "image/png",
          "Content-Disposition": `attachment; filename=${path.basename(pfpPath)}`,
          "Content-Length": size,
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
    "/system/upload-pfp",
    [validatedRequest, flexUserRoleValid([ROLES.all]), handlePfpUpload],
    typedHandler(
      { params: z.object({}) },
      async ({ raw: request }, response) => {
        try {
          const user = await userFromSession(request, response);
          const uploadedFileName = request.file?.filename;
          if (!uploadedFileName) {
            return response
              .status(400)
              .json({ message: "File upload failed." });
          }

          if (!user) return response.sendStatus(401);
          const userRecord = await User.get({ id: user.id });
          if (!userRecord) return response.sendStatus(404);
          const oldPfpFilename = userRecord.pfpFilename;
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

          const { success, error } = await User.update(user.id, {
            pfpFilename: uploadedFileName,
          });

          return response.status(success ? 200 : 500).json({
            message: success
              ? "Profile picture uploaded successfully."
              : error || "Failed to update with new profile picture.",
          });
        } catch (error) {
          console.error("Error processing the profile picture upload:", error);
          response.status(500).json({ message: "Internal server error" });
        }
      }
    )
  );

  app.delete(
    "/system/remove-pfp",
    [validatedRequest, flexUserRoleValid([ROLES.all])],
    typedHandler(
      { params: z.object({}) },
      async ({ raw: request }, response) => {
        try {
          const user = await userFromSession(request, response);
          if (!user) return response.sendStatus(401);
          const userRecord = await User.get({ id: user.id });
          if (!userRecord) return response.sendStatus(404);
          const oldPfpFilename = userRecord.pfpFilename;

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

          const { success, error } = await User.update(user.id, {
            pfpFilename: null,
          });

          return response.status(success ? 200 : 500).json({
            message: success
              ? "Profile picture removed successfully."
              : error || "Failed to remove profile picture.",
          });
        } catch (error) {
          console.error("Error processing the profile picture removal:", error);
          response.status(500).json({ message: "Internal server error" });
        }
      }
    )
  );

  app.post(
    "/system/upload-logo",
    [
      validatedRequest,
      flexUserRoleValid([ROLES.admin, ROLES.manager]),
      handleAssetUpload,
    ],
    typedHandler(
      { params: z.object({}) },
      async ({ raw: request }, response) => {
        if (!request?.file || !request?.file.originalname) {
          return response
            .status(400)
            .json({ message: "No logo file provided." });
        }

        if (!validFilename(request.file.originalname)) {
          return response.status(400).json({
            message: "Invalid file name. Please choose a different file.",
          });
        }

        try {
          const newFilename = await renameLogoFile(request.file.originalname);
          const existingLogoFilename =
            await SystemSettings.currentLogoFilename();
          if (existingLogoFilename)
            await removeCustomLogo(existingLogoFilename);

          const { success, error } = await SystemSettings._updateSettings({
            logo_filename: newFilename,
          });

          return response.status(success ? 200 : 500).json({
            message: success
              ? "Logo uploaded successfully."
              : error || "Failed to update with new logo.",
          });
        } catch (error) {
          console.error("Error processing the logo upload:", error);
          response.status(500).json({ message: "Error uploading the logo." });
        }
      }
    )
  );

  app.get("/system/is-default-logo", async (_: Request, response: Response) => {
    try {
      const currentLogoFilename = await SystemSettings.currentLogoFilename();
      const isDefaultLogo =
        !currentLogoFilename || isDefaultFilename(currentLogoFilename);
      response.status(200).json({ isDefaultLogo });
    } catch (error) {
      console.error("Error processing the logo request:", error);
      response.status(500).json({ message: "Internal server error" });
    }
  });

  app.get(
    "/system/remove-logo",
    [validatedRequest, flexUserRoleValid([ROLES.admin, ROLES.manager])],
    async (_request: Request, response: Response) => {
      try {
        const currentLogoFilename = await SystemSettings.currentLogoFilename();
        if (currentLogoFilename) await removeCustomLogo(currentLogoFilename);
        const { success, error } = await SystemSettings._updateSettings({
          logo_filename: LOGO_FILENAME,
        });

        return response.status(success ? 200 : 500).json({
          message: success
            ? "Logo removed successfully."
            : error || "Failed to update with new logo.",
        });
      } catch (error) {
        console.error("Error processing the logo removal:", error);
        response.status(500).json({ message: "Error removing the logo." });
      }
    }
  );
}

export { registerSystemAssetEndpoints };
