import { z } from "zod";
import { typedHandler } from "../utils/http/typedHandler.ts";
import { errorMessage } from "../utils/errors/message.ts";
import type { Router } from "express";
import { v4 as uuidv4 } from "uuid";
import { userFromSession, multiUserMode } from "../utils/http/index.ts";
import { validatedRequest } from "../utils/middleware/validatedRequest.ts";
import { streamChatWithWorkspace } from "../utils/chats/stream.ts";
import {
  ROLES,
  flexUserRoleValid,
} from "../utils/middleware/multiUserProtected.ts";
import { EventLogs } from "../models/eventLogs.ts";
import {
  validWorkspaceAndThreadSlug,
  validWorkspaceSlug,
  manageWorkspaceThread,
} from "../utils/middleware/validWorkspace.ts";
import { writeResponseChunk } from "../utils/helpers/chat/responses.ts";
import { WorkspaceThread } from "../models/workspaceThread.ts";
import { User } from "../models/user.ts";
import { acceptThreadSubmission } from "../models/threadLifecycle.ts";

const attachmentSchema = z.looseObject({
  mime: z.string().optional(),
  name: z.string().optional(),
  contentString: z.string().optional(),
});
function chatEndpoints(app: Router) {
  if (!app) return;

  app.post(
    "/workspace/:slug/stream-chat",
    [validatedRequest, flexUserRoleValid([ROLES.all]), validWorkspaceSlug],
    typedHandler(
      {
        body: z.object({
          message: z.string().optional(),
          attachments: z.array(attachmentSchema).optional(),
          predefinedAgentId: z
            .union([z.number().int().positive(), z.string().min(1)])
            .nullish(),
        }),
        params: z.object({ slug: z.string().min(1) }),
      },
      async ({ raw: request, body: parsedBody }, response) => {
        try {
          const user = await userFromSession(request, response);
          const {
            message,
            attachments = [],
            predefinedAgentId = null,
          } = parsedBody;
          const workspace = response.locals.workspace;

          if (typeof message !== "string" || message.trim().length === 0) {
            response.status(400).json({
              id: uuidv4(),
              type: "abort",
              textResponse: null,
              sources: [],
              close: true,
              error: "Message is empty.",
            });
            return;
          }

          response.setHeader("Cache-Control", "no-cache");
          response.setHeader("Content-Type", "text/event-stream");
          response.setHeader("Access-Control-Allow-Origin", "*");
          response.setHeader("Connection", "keep-alive");
          response.flushHeaders();

          if (
            multiUserMode(response) &&
            !(user && (await User.canSendChat(user)))
          ) {
            writeResponseChunk(response, {
              id: uuidv4(),
              type: "abort",
              textResponse: null,
              sources: [],
              close: true,
              error: `You have met your maximum 24 hour chat quota of ${user?.dailyMessageLimit} chats. Try again later.`,
            });
            return;
          }

          await streamChatWithWorkspace(
            response,
            workspace,
            message,
            workspace?.chatMode,
            user,
            null,
            attachments,
            predefinedAgentId
          );

          await EventLogs.logEvent(
            "sent_chat",
            {
              workspaceName: workspace?.name,
              chatModel: workspace?.chatModel || "System Default",
            },
            user?.id
          );
          response.end();
        } catch (e) {
          console.error(e);
          writeResponseChunk(response, {
            id: uuidv4(),
            type: "abort",
            textResponse: null,
            sources: [],
            close: true,
            error: errorMessage(e),
          });
          response.end();
        }
      }
    )
  );

  app.post(
    "/workspace/:slug/thread/:threadSlug/stream-chat",
    [
      validatedRequest,
      flexUserRoleValid([ROLES.all]),
      validWorkspaceAndThreadSlug,
      manageWorkspaceThread,
    ],
    typedHandler(
      {
        body: z.object({
          message: z.string().optional(),
          attachments: z.array(attachmentSchema).optional(),
          predefinedAgentId: z
            .union([z.number().int().positive(), z.string().min(1)])
            .nullish(),
        }),
        params: z.object({
          slug: z.string().min(1),
          threadSlug: z.string().min(1),
        }),
      },
      async ({ raw: request, body: parsedBody }, response) => {
        try {
          const user = await userFromSession(request, response);
          const {
            message,
            attachments = [],
            predefinedAgentId = null,
          } = parsedBody;
          const workspace = response.locals.workspace;
          const thread = response.locals.thread;

          if (typeof message !== "string" || message.trim().length === 0) {
            response.status(400).json({
              id: uuidv4(),
              type: "abort",
              textResponse: null,
              sources: [],
              close: true,
              error: "Message is empty.",
            });
            return;
          }

          response.setHeader("Cache-Control", "no-cache");
          response.setHeader("Content-Type", "text/event-stream");
          response.setHeader("Access-Control-Allow-Origin", "*");
          response.setHeader("Connection", "keep-alive");
          response.flushHeaders();

          if (
            multiUserMode(response) &&
            !(user && (await User.canSendChat(user)))
          ) {
            writeResponseChunk(response, {
              id: uuidv4(),
              type: "abort",
              textResponse: null,
              sources: [],
              close: true,
              error: `You have met your maximum 24 hour chat quota of ${user?.dailyMessageLimit} chats. Try again later.`,
            });
            return;
          }

          await acceptThreadSubmission(thread.id);

          // Naming must not wait for a potentially long-running response.
          void WorkspaceThread.autoRenameThread({
            prompt: message,
            thread,
            workspace,
            user,
            onRename: (thread) => {
              if (response.writableEnded || response.destroyed) return;
              writeResponseChunk(response, {
                action: "rename_thread",
                thread: {
                  slug: thread.slug,
                  name: thread.name,
                },
              });
            },
          }).catch((error) => console.error(errorMessage(error)));

          await streamChatWithWorkspace(
            response,
            workspace,
            message,
            workspace?.chatMode,
            user,
            thread,
            attachments,
            predefinedAgentId
          );

          await EventLogs.logEvent(
            "sent_chat",
            {
              workspaceName: workspace.name,
              thread: thread.name,
              chatModel: workspace?.chatModel || "System Default",
            },
            user?.id
          );
          response.end();
        } catch (e) {
          console.error(e);
          writeResponseChunk(response, {
            id: uuidv4(),
            type: "abort",
            textResponse: null,
            sources: [],
            close: true,
            error: errorMessage(e),
          });
          response.end();
        }
      }
    )
  );
}

export { chatEndpoints };
