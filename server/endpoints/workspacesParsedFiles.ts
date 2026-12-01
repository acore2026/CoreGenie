import { z } from "zod";
import { typedHandler } from "../utils/http/typedHandler.ts";
import { errorMessage } from "../utils/errors/message.ts";
import type { Router, Request, Response } from "express";
import { multiUserMode, userFromSession } from "../utils/http/index.ts";
import { handleFileUpload } from "../utils/files/multer.ts";
import { validatedRequest } from "../utils/middleware/validatedRequest.ts";
import {
  flexUserRoleValid,
  ROLES,
} from "../utils/middleware/multiUserProtected.ts";
import { EventLogs } from "../models/eventLogs.ts";
import { validWorkspaceSlug } from "../utils/middleware/validWorkspace.ts";
import { CollectorApi } from "../utils/collectorApi/index.ts";
import { WorkspaceThread } from "../models/workspaceThread.ts";
import { WorkspaceParsedFiles } from "../models/workspaceParsedFiles.ts";
import { canViewThread, retainThreadDraft } from "../models/threadLifecycle.ts";

function workspaceParsedFilesEndpoints(app: Router) {
  if (!app) return;

  app.get(
    "/workspace/:slug/parsed-files",
    [validatedRequest, flexUserRoleValid([ROLES.all]), validWorkspaceSlug],
    async (request: Request, response: Response) => {
      try {
        const threadSlug = request.query.threadSlug || null;
        const user = await userFromSession(request, response);
        const workspace = response.locals.workspace;
        const thread = threadSlug
          ? await WorkspaceThread.get({
              slug: String(threadSlug),
              workspace_id: workspace.id,
            })
          : null;
        if (
          threadSlug &&
          (!thread ||
            (multiUserMode(response) &&
              !canViewThread(thread, user?.id ?? null)))
        )
          return response.sendStatus(404).end();
        const { files, contextWindow, currentContextTokenCount } =
          await WorkspaceParsedFiles.getContextMetadataAndLimits(
            workspace,
            thread || null,
            multiUserMode(response) ? user : null
          );

        return response
          .status(200)
          .json({ files, contextWindow, currentContextTokenCount });
      } catch (e) {
        console.error(errorMessage(e), e);
        return response.sendStatus(500).end();
      }
    }
  );

  app.delete(
    "/workspace/:slug/delete-parsed-files",
    [validatedRequest, flexUserRoleValid([ROLES.all]), validWorkspaceSlug],
    typedHandler(
      {
        body: z.object({
          fileIds: z.array(z.coerce.number().int().positive()),
        }),
        params: z.object({ slug: z.string().min(1) }),
      },
      async ({ raw: request, body: parsedBody }, response) => {
        try {
          const { fileIds = [] } = parsedBody;
          if (!fileIds.length) return response.sendStatus(400).end();
          const user = await userFromSession(request, response);
          const workspace = response.locals.workspace;
          const success = await WorkspaceParsedFiles.delete({
            id: {
              in: fileIds,
            },
            ...(user ? { userId: user.id } : {}),
            workspaceId: workspace.id,
          });
          return response.status(success ? 200 : 403).end();
        } catch (e) {
          console.error(errorMessage(e), e);
          return response.sendStatus(500).end();
        }
      }
    )
  );

  app.post(
    "/workspace/:slug/embed-parsed-file/:fileId",
    [
      validatedRequest,
      // Embed is still an admin/manager only feature
      flexUserRoleValid([ROLES.admin, ROLES.manager]),
      validWorkspaceSlug,
    ],
    typedHandler(
      {
        params: z.object({
          slug: z.string().min(1),
          fileId: z.string().min(1),
        }),
      },
      async ({ raw: request, params: routeParams }, response) => {
        const { fileId = null } = routeParams;
        try {
          const user = await userFromSession(request, response);
          const workspace = response.locals.workspace;

          if (!fileId) return response.sendStatus(400).end();
          const { success, error, document } =
            await WorkspaceParsedFiles.moveToDocumentsAndEmbed(
              user,
              fileId,
              workspace
            );

          if (!success) {
            return response.status(500).json({
              success: false,
              error: error || "Failed to embed file",
            });
          }

          await EventLogs.logEvent(
            "document_embedded",
            {
              documentName: document?.filename || "unknown",
              workspaceId: workspace.id,
            },
            user?.id
          );

          return response.status(200).json({
            success: true,
            error: null,
            document,
          });
        } catch (e) {
          console.error(errorMessage(e), e);
          return response.sendStatus(500).end();
        }
      }
    )
  );

  app.post(
    "/workspace/:slug/parse",
    [
      validatedRequest,
      flexUserRoleValid([ROLES.all]),
      handleFileUpload,
      validWorkspaceSlug,
    ],
    typedHandler(
      {
        body: z.object({ threadSlug: z.string().nullish() }).default({}),
        params: z.object({ slug: z.string().min(1) }),
      },
      async ({ raw: request, body: parsedBody }, response) => {
        try {
          const user = await userFromSession(request, response);
          const workspace = response.locals.workspace;
          const Collector = new CollectorApi();
          const { threadSlug = null } = parsedBody;
          const thread = threadSlug
            ? await WorkspaceThread.get({
                slug: String(threadSlug),
                workspace_id: workspace.id,
              })
            : null;
          if (
            threadSlug &&
            (!thread ||
              (multiUserMode(response) &&
                !canViewThread(thread, user?.id ?? null)))
          )
            return response.sendStatus(404).end();
          // Protect the draft before asynchronous parsing can overlap navigation.
          await retainThreadDraft(thread?.id ?? null);
          if (!request.file)
            return response
              .status(400)
              .json({ success: false, error: "请选择要上传的文件。" });
          const { originalname } = request.file;
          const processingOnline = await Collector.online();

          if (!processingOnline) {
            return response.status(500).json({
              success: false,
              error: `Document processing API is not online. Document ${originalname} will not be parsed.`,
            });
          }

          const result = await Collector.parseDocument(originalname);
          if (!result || !result.success || !result.documents?.length) {
            return response.status(500).json({
              success: false,
              error:
                (result && result.reason) ||
                "No document returned from collector",
            });
          }

          const files = await Promise.all(
            result.documents.map(async (doc) => {
              const { pageContent: _content, ...metadata } = doc;
              const filename = `${originalname}-${doc.id}.json`;
              const { file, error: dbError } =
                await WorkspaceParsedFiles.create({
                  filename,
                  workspaceId: workspace.id,
                  userId: user?.id || null,
                  threadId: thread?.id || null,
                  metadata: JSON.stringify(metadata),
                  tokenCountEstimate: doc.token_count_estimate || 0,
                });

              if (dbError) throw new Error(dbError);
              return file;
            })
          );

          Collector.log(`Document ${originalname} parsed successfully.`);
          await EventLogs.logEvent(
            "document_uploaded_to_chat",
            {
              documentName: originalname,
              workspace: workspace.slug,
              thread: thread?.name || null,
            },
            user?.id
          );

          return response.status(200).json({
            success: true,
            error: null,
            files,
          });
        } catch (e) {
          console.error(errorMessage(e), e);
          return response.sendStatus(500).end();
        }
      }
    )
  );
}

export { workspaceParsedFilesEndpoints };
