import { parseJsonObject } from "../utils/http/jsonObject.ts";
import { record } from "../agent-system/message.ts";
import { errorMessage } from "../utils/errors/message.ts";
import type { Router, Request, Response } from "express";
import { userFromSession, multiUserMode } from "../utils/http/index.ts";
import { validatedRequest } from "../utils/middleware/validatedRequest.ts";
import {
  flexUserRoleValid,
  ROLES,
} from "../utils/middleware/multiUserProtected.ts";
import { WorkspaceChats } from "../models/workspaceChats.ts";
import { Workspace } from "../models/workspace.ts";
import { ScheduledJobRun } from "../models/scheduledJobRun.ts";
import { generatedFiles as createFilesLib } from "../services/generatedFiles/index.ts";

/**
 * Endpoints for serving agent-generated files (PPTX, etc.) with authentication
 * and ownership validation.
 */
function agentFileServerEndpoints(app: Router) {
  if (!app) return;

  /**
   * Download a generated file by its storage filename.
   * Validates that the requesting user has access to the workspace
   * where the file was generated.
   */
  app.get(
    "/agent-skills/generated-files/:filename",
    [validatedRequest, flexUserRoleValid([ROLES.all])],
    async (request: Request, response: Response) => {
      try {
        const user = await userFromSession(request, response);
        const { filename } = request.params;
        if (!filename)
          return response.status(400).json({ error: "Filename is required" });

        // Validate filename format
        const parsed = createFilesLib.parseFilename(filename);
        if (!parsed) {
          return response
            .status(400)
            .json({ error: "Invalid filename format" });
        }

        // Find a chat or scheduled job run that references this file
        const fileSource = await findFileSource(filename, {
          user,
          isMultiUser: Boolean(multiUserMode(response)),
        });

        if (!fileSource) {
          return response.status(404).json({
            error: "File not found or access denied",
          });
        }

        // Retrieve the file from storage
        const fileData = await createFilesLib.getGeneratedFile(filename);
        if (!fileData) {
          return response
            .status(404)
            .json({ error: "File not found in storage" });
        }

        // Get mime type and set headers for download
        const mimeType = createFilesLib.getMimeType(`.${parsed.extension}`);
        const safeFilename = createFilesLib.sanitizeFilenameForHeader(
          fileSource.displayFilename || filename
        );
        response.setHeader("Content-Type", mimeType);
        response.setHeader(
          "Content-Disposition",
          `attachment; filename="${safeFilename}"`
        );
        response.setHeader("Content-Length", fileData.buffer.length);
        response.send(fileData.buffer);
        return;
      } catch (error) {
        console.error("[agentFileServer] Download error:", errorMessage(error));
        return response.status(500).json({ error: "Failed to download file" });
      }
    }
  );
}

/**
 * Locates the source record (a workspace chat or a scheduled job run) that
 * references the given storage filename, and confirms the requester has access.
 *
 * Search order:
 *   1. Workspace chats the user can access (per multi-user permissions).
 *   2. Scheduled job runs — single-user only, so no per-user access check.
 *
 * @param {string} storageFilename
 * @param {{ user: object|null, isMultiUser: boolean }} ctx
 * @returns {Promise<{workspaceId: number|null, displayFilename: string}|null>}
 */
type Access = {
  user: Awaited<ReturnType<typeof userFromSession>>;
  isMultiUser: boolean;
};
async function findFileSource(
  storageFilename: string,
  { user, isMultiUser }: Access
) {
  try {
    const fromChat = await findInWorkspaceChats(storageFilename, {
      user,
      isMultiUser,
    });
    if (fromChat) return fromChat;

    if (isMultiUser) return null;

    return await findInScheduledJobRuns(storageFilename);
  } catch (error) {
    console.error("[findFileSource] Error:", errorMessage(error));
    return null;
  }
}

function matchingFile(encoded: string | null, filename: string) {
  const { outputs } = parseJsonObject(encoded);
  if (!Array.isArray(outputs)) return null;
  for (const item of outputs) {
    if (
      record(item) &&
      record(item.payload) &&
      item.payload.storageFilename === filename
    )
      return item.payload;
  }
  return null;
}

// Search workspace chats the user has access to. In single-user mode all
// workspaces are accessible; in multi-user mode only workspaces assigned to
// the user are. Returns the matching chat's workspace + display filename.
async function findInWorkspaceChats(
  storageFilename: string,
  { user, isMultiUser }: Access
) {
  if (isMultiUser && !user) return null;
  const workspaces =
    isMultiUser && user
      ? await Workspace.whereWithUser(user)
      : await Workspace.where();

  const workspaceIds = workspaces.map((w) => w.id);
  if (workspaceIds.length === 0) return null;

  // DB-level filter so we don't load every chat into memory.
  const chats = await WorkspaceChats.where({
    workspaceId: { in: workspaceIds },
    include: true,
    response: { contains: storageFilename },
  });

  for (const chat of chats) {
    const output = matchingFile(chat.response, storageFilename);
    if (!output) continue;
    return {
      workspaceId: chat.workspaceId,
      displayFilename:
        typeof output.filename === "string"
          ? output.filename
          : typeof output.displayFilename === "string"
            ? output.displayFilename
            : storageFilename,
    };
  }

  return null;
}

// Search completed scheduled job runs. Scheduled jobs are single-user only,
// so this skips access control. Returns the matching run's display filename.
async function findInScheduledJobRuns(storageFilename: string) {
  const runs = await ScheduledJobRun.where({
    status: "completed",
    result: { contains: storageFilename },
  });

  for (const run of runs) {
    const output = matchingFile(run.result, storageFilename);
    if (!output) continue;
    return {
      workspaceId: null,
      displayFilename:
        typeof output.filename === "string" ? output.filename : storageFilename,
    };
  }

  return null;
}

export { agentFileServerEndpoints };
