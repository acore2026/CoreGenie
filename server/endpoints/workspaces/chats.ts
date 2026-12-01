import { z } from "zod";
import { typedHandler } from "../../utils/http/typedHandler.ts";
import type { Request, Response, Router } from "express";
import truncate from "truncate";
import {
  multiUserMode,
  userFromSession,
  safeJsonParse,
} from "../../utils/http/index.ts";
import { Workspace } from "../../models/workspace.ts";
import { WorkspaceChats } from "../../models/workspaceChats.ts";
import { stripThinkingFromText } from "../../utils/helpers/index.ts";
import { validatedRequest } from "../../utils/middleware/validatedRequest.ts";
import {
  flexUserRoleValid,
  ROLES,
} from "../../utils/middleware/multiUserProtected.ts";
import { EventLogs } from "../../models/eventLogs.ts";
import { WorkspaceSuggestedMessages } from "../../models/workspacesSuggestedMessages.ts";
import { validWorkspaceSlug } from "../../utils/middleware/validWorkspace.ts";
import { convertToChatHistory } from "../../utils/helpers/chat/responses.ts";
import { WorkspaceThread } from "../../models/workspaceThread.ts";
import {
  canViewThread,
  acceptThreadSubmission,
} from "../../models/threadLifecycle.ts";

async function canManageWorkspaceChat({
  chat,
  user,
  response,
}: {
  chat: {
    thread_id?: number | null;
    user_id?: number | null;
    workspaceId?: number;
  };
  user: { id?: number; role?: string } | null;
  response: Response;
}): Promise<boolean> {
  if (!multiUserMode(response)) return true;
  if (!chat?.thread_id) return chat?.user_id === user?.id;
  if ([ROLES.admin, ROLES.manager].includes(user?.role ?? "")) return true;
  return Boolean(
    await WorkspaceThread.get({
      id: chat.thread_id,
      workspace_id: chat.workspaceId,
      user_id: user?.id,
    })
  );
}

function registerWorkspaceChatEndpoints(app: Router): void {
  app.get(
    "/workspace/:slug/chats",
    [validatedRequest, flexUserRoleValid([ROLES.all])],
    async (request: Request, response: Response) => {
      try {
        const { slug } = request.params;
        const user = await userFromSession(request, response);
        const workspace = multiUserMode(response)
          ? await Workspace.getAccessibleWithUser(user, { slug })
          : await Workspace.get({ slug });

        if (!workspace) {
          response.sendStatus(400).end();
          return;
        }

        const history = multiUserMode(response)
          ? !user ||
            ("viewerAccess" in workspace &&
              workspace.viewerAccess === "public_readonly")
            ? []
            : await WorkspaceChats.forWorkspaceByUser(workspace.id, user.id)
          : await WorkspaceChats.forWorkspace(workspace.id);
        response.status(200).json({ history: convertToChatHistory(history) });
      } catch (e: unknown) {
        const err = e as Error;
        console.error(err.message, err);
        response.sendStatus(500).end();
      }
    }
  );

  app.delete(
    "/workspace/:slug/delete-chats",
    [validatedRequest, flexUserRoleValid([ROLES.all]), validWorkspaceSlug],
    typedHandler(
      {
        body: z.object({
          chatIds: z.array(z.coerce.number().int().positive()).optional(),
        }),
        params: z.object({ slug: z.string().min(1) }),
      },
      async ({ raw: request, body: parsedBody }, response) => {
        try {
          const { chatIds = [] } = parsedBody;
          const user = await userFromSession(request, response);
          const workspace = response.locals.workspace;

          if (!workspace || !Array.isArray(chatIds)) {
            response.sendStatus(400).end();
            return;
          }

          const requestedChats = await WorkspaceChats.where({
            id: { in: chatIds.map((id: unknown) => Number(id)) },
            workspaceId: workspace.id,
          });
          const manageableChatIds: number[] = [];
          for (const chat of requestedChats) {
            if (await canManageWorkspaceChat({ chat, user, response }))
              manageableChatIds.push(chat.id);
          }
          await WorkspaceChats.delete({
            id: { in: manageableChatIds },
            workspaceId: workspace.id,
          });

          response.sendStatus(200).end();
        } catch (e: unknown) {
          const err = e as Error;
          console.error(err.message, err);
          response.sendStatus(500).end();
        }
      }
    )
  );

  app.delete(
    "/workspace/:slug/delete-edited-chats",
    [validatedRequest, flexUserRoleValid([ROLES.all]), validWorkspaceSlug],
    typedHandler(
      {
        body: z.object({ startingId: z.coerce.number().int().positive() }),
        params: z.object({ slug: z.string().min(1) }),
      },
      async ({ raw: request, body: parsedBody }, response) => {
        try {
          const { startingId } = parsedBody;
          const user = await userFromSession(request, response);
          const workspace = response.locals.workspace;

          await WorkspaceChats.delete({
            workspaceId: workspace.id,
            thread_id: null,
            user_id: user?.id,
            id: { gte: Number(startingId) },
          });

          response.sendStatus(200).end();
        } catch (e: unknown) {
          const err = e as Error;
          console.error(err.message, err);
          response.sendStatus(500).end();
        }
      }
    )
  );

  app.post(
    "/workspace/:slug/update-chat",
    [validatedRequest, flexUserRoleValid([ROLES.all]), validWorkspaceSlug],
    typedHandler(
      {
        body: z.object({
          chatId: z.coerce.number().int().positive(),
          newText: z.string().nullish(),
          role: z.enum(["assistant", "user"]).optional(),
        }),
        params: z.object({ slug: z.string().min(1) }),
      },
      async ({ raw: request, body: parsedBody }, response) => {
        try {
          const { chatId, newText = null, role = "assistant" } = parsedBody;
          if (!newText || !String(newText).trim())
            throw new Error("Cannot save empty edit");

          const user = await userFromSession(request, response);
          const workspace = response.locals.workspace;
          const existingChat = await WorkspaceChats.get({
            workspaceId: workspace.id,
            thread_id: null,
            user_id: user?.id,
            id: Number(chatId),
          });
          if (!existingChat) throw new Error("Invalid chat.");

          if (role === "user") {
            await WorkspaceChats._update(existingChat.id, {
              prompt: String(newText),
            });
          } else {
            const chatResponse = safeJsonParse(existingChat.response, null);
            if (!chatResponse) throw new Error("Failed to parse chat response");
            await WorkspaceChats._update(existingChat.id, {
              response: JSON.stringify({
                ...chatResponse,
                text: String(newText),
                parts: undefined,
              }),
            });
          }

          response.sendStatus(200).end();
        } catch (e: unknown) {
          const err = e as Error;
          console.error(err.message, err);
          response.sendStatus(500).end();
        }
      }
    )
  );

  app.post(
    "/workspace/:slug/chat-feedback/:chatId",
    [validatedRequest, flexUserRoleValid([ROLES.all]), validWorkspaceSlug],
    typedHandler(
      {
        body: z.object({
          feedback: z
            .union([z.boolean(), z.literal(0), z.literal(1)])
            .nullish(),
        }),
        params: z.object({
          slug: z.string().min(1),
          chatId: z.string().min(1),
        }),
      },
      async (
        { raw: request, body: parsedBody, params: routeParams },
        response
      ) => {
        try {
          const { chatId } = routeParams;
          const { feedback = null } = parsedBody;
          const user = await userFromSession(request, response);
          const existingChat = await WorkspaceChats.get({
            id: Number(chatId),
            workspaceId: response.locals.workspace.id,
          });

          if (
            !existingChat ||
            !(await canManageWorkspaceChat({
              chat: existingChat,
              user,
              response,
            }))
          ) {
            return response.status(404).json({ success: false });
          }
          await WorkspaceChats.updateFeedbackScore(Number(chatId), feedback);
          return response.status(200).json({ success: true });
        } catch (error) {
          console.error("Error updating chat feedback:", error);
          response.status(500).end();
        }
      }
    )
  );

  app.get(
    "/workspace/:slug/suggested-messages",
    [validatedRequest, flexUserRoleValid([ROLES.all]), validWorkspaceSlug],
    async function (request: Request, response: Response) {
      try {
        const { slug } = request.params;
        const suggestedMessages =
          await WorkspaceSuggestedMessages.getMessages(slug);
        response.status(200).json({ success: true, suggestedMessages });
      } catch (error) {
        console.error("Error fetching suggested messages:", error);
        response
          .status(500)
          .json({ success: false, message: "Internal server error" });
      }
    }
  );

  app.post(
    "/workspace/:slug/suggested-messages",
    [validatedRequest, flexUserRoleValid([ROLES.admin, ROLES.manager])],
    typedHandler(
      {
        body: z.object({
          messages: z
            .array(z.object({ heading: z.string(), message: z.string() }))
            .optional(),
        }),
        params: z.object({ slug: z.string().min(1) }),
      },
      async ({ body: parsedBody, params: routeParams }, response) => {
        try {
          const { messages = [] } = parsedBody;
          const { slug } = routeParams;
          if (!Array.isArray(messages)) {
            return response.status(400).json({
              success: false,
              message: "Invalid message format. Expected an array of messages.",
            });
          }

          await WorkspaceSuggestedMessages.saveAll(messages, slug);
          return response.status(200).json({
            success: true,
            message: "Suggested messages saved successfully.",
          });
        } catch (error) {
          console.error("Error processing the suggested messages:", error);
          response.status(500).json({
            success: true,
            message: "Error saving the suggested messages.",
          });
        }
      }
    )
  );

  app.post(
    "/workspace/:slug/thread/fork",
    [validatedRequest, flexUserRoleValid([ROLES.all]), validWorkspaceSlug],
    typedHandler(
      {
        body: z.object({
          chatId: z.coerce.number().int().positive(),
          threadSlug: z.string().nullish(),
        }),
        params: z.object({ slug: z.string().min(1) }),
      },
      async ({ raw: request, body: parsedBody }, response) => {
        try {
          const user = await userFromSession(request, response);
          const workspace = response.locals.workspace;
          const { chatId, threadSlug } = parsedBody;
          if (!chatId)
            return response.status(400).json({ message: "chatId is required" });

          const sourceThread = threadSlug
            ? await WorkspaceThread.get({
                slug: String(threadSlug),
                workspace_id: workspace.id,
              })
            : null;
          if (
            threadSlug &&
            (!sourceThread ||
              (multiUserMode(response) &&
                !canViewThread(sourceThread, user?.id ?? null)))
          ) {
            return response.sendStatus(404).end();
          }
          const threadId = sourceThread?.id ?? null;
          const chatsToFork = await WorkspaceChats.where(
            {
              workspaceId: workspace.id,
              ...(threadId ? {} : { user_id: user?.id }),
              include: true,
              thread_id: threadId,
              api_session_id: null,
              id: { lte: Number(chatId) },
            },
            null,
            { id: "asc" }
          );

          const { thread: newThread, message: threadError } =
            await WorkspaceThread.new(workspace, user?.id);
          if (threadError || !newThread)
            return response.status(500).json({ error: threadError });

          let lastMessageText = "";
          const chatsData = chatsToFork.map(
            (chat: { prompt: string; response: string }) => {
              const chatResponse = safeJsonParse(chat.response, {});
              if (
                chatResponse &&
                typeof chatResponse === "object" &&
                "text" in chatResponse &&
                typeof chatResponse.text === "string"
              )
                lastMessageText = stripThinkingFromText(chatResponse.text);

              return {
                workspaceId: workspace.id,
                prompt: chat.prompt,
                response: JSON.stringify(chatResponse),
                user_id: user?.id,
                thread_id: newThread.id,
              };
            }
          );
          await WorkspaceChats.bulkCreate(chatsData);
          if (chatsData.length) await acceptThreadSubmission(newThread.id);
          await WorkspaceThread.update(newThread, {
            name: lastMessageText
              ? truncate(lastMessageText, 22)
              : "Forked Thread",
          });

          await EventLogs.logEvent(
            "thread_forked",
            {
              workspaceName: workspace?.name || "Unknown Workspace",
              threadName: newThread.name,
            },
            user?.id
          );
          response.status(200).json({ newThreadSlug: newThread.slug });
        } catch (e: unknown) {
          const err = e as Error;
          console.error(err.message, err);
          response.status(500).json({ message: "Internal server error" });
        }
      }
    )
  );

  app.put(
    "/workspace/workspace-chats/:id",
    [validatedRequest, flexUserRoleValid([ROLES.all])],
    typedHandler(
      { params: z.object({ id: z.string().min(1) }) },
      async ({ raw: request, params: routeParams }, response) => {
        try {
          const { id } = routeParams;
          const user = await userFromSession(request, response);
          const validChat = await WorkspaceChats.get({
            id: Number(id),
            user_id: user?.id ?? null,
          });
          if (!validChat) {
            return response
              .status(404)
              .json({ success: false, error: "Chat not found." });
          }

          await WorkspaceChats._update(validChat.id, { include: false });
          response.json({ success: true, error: null });
        } catch (e: unknown) {
          const err = e as Error;
          console.error(err.message, err);
          response.status(500).json({ success: false, error: "Server error" });
        }
      }
    )
  );

  app.get(
    "/workspace/:slug/prompt-history",
    [validatedRequest, flexUserRoleValid([ROLES.all]), validWorkspaceSlug],
    async (_: Request, response: Response) => {
      try {
        response.status(200).json({
          history: await Workspace.promptHistory({
            workspaceId: response.locals.workspace.id,
          }),
        });
      } catch (error) {
        console.error("Error fetching prompt history:", error);
        response.sendStatus(500).end();
      }
    }
  );

  app.delete(
    "/workspace/:slug/prompt-history",
    [
      validatedRequest,
      flexUserRoleValid([ROLES.admin, ROLES.manager]),
      validWorkspaceSlug,
    ],
    typedHandler(
      { params: z.object({ slug: z.string().min(1) }) },
      async (_, response) => {
        try {
          response.status(200).json({
            success: await Workspace.deleteAllPromptHistory({
              workspaceId: response.locals.workspace.id,
            }),
          });
        } catch (error) {
          console.error("Error clearing prompt history:", error);
          response.sendStatus(500).end();
        }
      }
    )
  );

  app.delete(
    "/workspace/prompt-history/:id",
    [
      validatedRequest,
      flexUserRoleValid([ROLES.admin, ROLES.manager]),
      validWorkspaceSlug,
    ],
    typedHandler(
      { params: z.object({ id: z.string().min(1) }) },
      async ({ params: routeParams }, response) => {
        try {
          const { id } = routeParams;
          response.status(200).json({
            success: await Workspace.deletePromptHistory({
              workspaceId: response.locals.workspace.id,
              id: Number(id),
            }),
          });
        } catch (error) {
          console.error("Error deleting prompt history:", error);
          response.sendStatus(500).end();
        }
      }
    )
  );
}

export { canManageWorkspaceChat, registerWorkspaceChatEndpoints };
