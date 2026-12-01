import type { Prisma } from "@prisma/client";
import prisma from "../utils/prisma/index.js";
import { errorMessage } from "../utils/errors/message.ts";
import { safeJSONStringify } from "../utils/helpers/chat/responses.js";

interface ChatInput {
  workspaceId: number;
  prompt: string;
  response?: unknown;
  user?: { id: number } | null;
  threadId?: number | null;
  include?: boolean;
  apiSessionId?: string | null;
}

const WorkspaceChats = {
  new: async function ({
    workspaceId,
    prompt,
    response = {},
    user = null,
    threadId = null,
    include = true,
    apiSessionId = null,
  }: ChatInput) {
    try {
      const chat = await prisma.workspace_chats.create({
        data: {
          workspaceId,
          prompt,
          response: safeJSONStringify(response),
          user_id: user?.id || null,
          thread_id: threadId,
          api_session_id: apiSessionId,
          include,
        },
      });
      return { chat, message: null };
    } catch (error) {
      console.error(errorMessage(error));
      return { chat: null, message: errorMessage(error) };
    }
  },

  forWorkspaceByUser: async function (
    workspaceId: number | null = null,
    userId: number | null = null,
    limit: number | null = null,
    orderBy: Prisma.workspace_chatsFindManyArgs["orderBy"] | null = null
  ) {
    if (!workspaceId || !userId) return [];
    try {
      const chats = await prisma.workspace_chats.findMany({
        where: {
          workspaceId,
          user_id: userId,
          thread_id: null, // this function is now only used for the default thread on workspaces and users
          api_session_id: null, // do not include api-session chats in the frontend for anyone.
          include: true,
        },
        ...(limit !== null ? { take: limit } : {}),
        ...(orderBy !== null ? { orderBy } : { orderBy: { id: "asc" } }),
      });
      return chats;
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },

  forWorkspaceByApiSessionId: async function (
    workspaceId: number | null = null,
    apiSessionId: string | null = null,
    limit: number | null = null,
    orderBy: Prisma.workspace_chatsFindManyArgs["orderBy"] | null = null
  ) {
    if (!workspaceId || !apiSessionId) return [];
    try {
      const chats = await prisma.workspace_chats.findMany({
        where: {
          workspaceId,
          user_id: null,
          api_session_id: String(apiSessionId),
          thread_id: null,
        },
        ...(limit !== null ? { take: limit } : {}),
        ...(orderBy !== null ? { orderBy } : { orderBy: { id: "asc" } }),
      });
      return chats;
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },

  forWorkspace: async function (
    workspaceId: number | null = null,
    limit: number | null = null,
    orderBy: Prisma.workspace_chatsFindManyArgs["orderBy"] | null = null
  ) {
    if (!workspaceId) return [];
    try {
      const chats = await prisma.workspace_chats.findMany({
        where: {
          workspaceId,
          thread_id: null, // this function is now only used for the default thread on workspaces
          api_session_id: null, // do not include api-session chats in the frontend for anyone.
          include: true,
        },
        ...(limit !== null ? { take: limit } : {}),
        ...(orderBy !== null ? { orderBy } : { orderBy: { id: "asc" } }),
      });
      return chats;
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },

  /**
   * @deprecated Use markThreadHistoryInvalidV2 instead.
   */
  markHistoryInvalid: async function (
    workspaceId: number | null = null,
    user: { id: number } | null = null
  ) {
    if (!workspaceId) return;
    try {
      await prisma.workspace_chats.updateMany({
        where: {
          workspaceId,
          user_id: user?.id,
          thread_id: null, // this function is now only used for the default thread on workspaces
        },
        data: {
          include: false,
        },
      });
      return;
    } catch (error) {
      console.error(errorMessage(error));
    }
  },

  /**
   * @deprecated Use markThreadHistoryInvalidV2 instead.
   */
  markThreadHistoryInvalid: async function (
    workspaceId: number | null = null,
    user: { id: number } | null = null,
    threadId: number | null = null
  ) {
    if (!workspaceId || !threadId) return;
    try {
      await prisma.workspace_chats.updateMany({
        where: {
          workspaceId,
          thread_id: threadId,
          user_id: user?.id,
        },
        data: {
          include: false,
        },
      });
      return;
    } catch (error) {
      console.error(errorMessage(error));
    }
  },

  /**
   * @description This function is used to mark a thread's history as invalid.
   * and works with an arbitrary where clause.
   * @param {Object} whereClause - The where clause to update the chats.
   * @param {Object} data - The data to update the chats with.
   * @returns {Promise<void>}
   */
  markThreadHistoryInvalidV2: async function (
    whereClause: Prisma.workspace_chatsWhereInput = {}
  ) {
    if (!whereClause) return;
    try {
      await prisma.workspace_chats.updateMany({
        where: whereClause,
        data: {
          include: false,
        },
      });
      return;
    } catch (error) {
      console.error(errorMessage(error));
    }
  },

  get: async function (
    clause: Prisma.workspace_chatsWhereInput = {},
    limit: number | null = null,
    orderBy: Prisma.workspace_chatsFindManyArgs["orderBy"] | null = null
  ) {
    try {
      const chat = await prisma.workspace_chats.findFirst({
        where: clause,
        ...(limit !== null ? { take: limit } : {}),
        ...(orderBy !== null ? { orderBy } : {}),
      });
      return chat || null;
    } catch (error) {
      console.error(errorMessage(error));
      return null;
    }
  },

  delete: async function (clause: Prisma.workspace_chatsWhereInput = {}) {
    try {
      await prisma.workspace_chats.deleteMany({
        where: clause,
      });
      return true;
    } catch (error) {
      console.error(errorMessage(error));
      return false;
    }
  },

  where: async function (
    clause: Prisma.workspace_chatsWhereInput = {},
    limit: number | null = null,
    orderBy: Prisma.workspace_chatsFindManyArgs["orderBy"] | null = null,
    offset: number | null = null
  ) {
    try {
      const chats = await prisma.workspace_chats.findMany({
        where: clause,
        ...(limit !== null ? { take: limit } : {}),
        ...(offset !== null ? { skip: offset } : {}),
        ...(orderBy !== null ? { orderBy } : {}),
      });
      return chats;
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },

  count: async function (clause: Prisma.workspace_chatsWhereInput = {}) {
    try {
      const count = await prisma.workspace_chats.count({
        where: clause,
      });
      return count;
    } catch (error) {
      console.error(errorMessage(error));
      return 0;
    }
  },

  whereWithData: async function (
    clause: Prisma.workspace_chatsWhereInput = {},
    limit: number | null = null,
    offset: number | null = null,
    orderBy: Prisma.workspace_chatsFindManyArgs["orderBy"] | null = null
  ) {
    const { Workspace } = await import("./workspace.ts");
    const { User } = await import("./user.ts");

    try {
      const results = await this.where(clause, limit, orderBy, offset);

      const enriched = [];
      for (const res of results) {
        const workspace = await Workspace.get({ id: res.workspaceId });
        const user = res.user_id ? await User.get({ id: res.user_id }) : null;
        enriched.push({
          ...res,
          workspace: workspace
            ? { name: workspace.name, slug: workspace.slug }
            : { name: "deleted workspace", slug: null },
          user: {
            username: user
              ? user.username
              : res.api_session_id !== null
                ? "API"
                : "unknown user",
          },
        });
      }
      return enriched;
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },
  updateFeedbackScore: async function (
    chatId: number | null = null,
    feedbackScore: boolean | number | null = null
  ) {
    if (!chatId) return;
    try {
      await prisma.workspace_chats.update({
        where: {
          id: Number(chatId),
        },
        data: {
          feedbackScore:
            feedbackScore === null ? null : Number(feedbackScore) === 1,
        },
      });
      return;
    } catch (error) {
      console.error(errorMessage(error));
    }
  },

  // Explicit update of settings + key validations.
  // Only use this method when directly setting a key value
  // that takes no user input for the keys being modified.
  _update: async function (
    id: number | null = null,
    data: Prisma.workspace_chatsUncheckedUpdateInput = {}
  ) {
    if (!id) throw new Error("No workspace chat id provided for update");

    try {
      await prisma.workspace_chats.update({
        where: { id },
        data,
      });
      return true;
    } catch (error) {
      console.error(errorMessage(error));
      return false;
    }
  },
  markMemoryProcessed: async function (ids: number[] = []) {
    if (!Array.isArray(ids) || ids.length === 0) return;
    try {
      const safeIds = ids.map(Number).filter(Number.isInteger);
      if (safeIds.length === 0) return;
      await prisma.workspace_chats.updateMany({
        where: { id: { in: safeIds } },
        data: { memoryProcessed: true },
      });
    } catch (error) {
      console.error(errorMessage(error));
    }
  },

  migrateToMultiUser: async function (adminUserId: number) {
    try {
      await prisma.workspace_chats.updateMany({
        where: { user_id: null },
        data: { user_id: adminUserId },
      });
      return true;
    } catch (error) {
      console.error(errorMessage(error));
      return false;
    }
  },

  bulkCreate: async function (
    chatsData: Prisma.workspace_chatsUncheckedCreateInput[]
  ) {
    // TODO: Replace with createMany when we update prisma to latest version
    // The version of prisma that we are currently using does not support createMany with SQLite
    try {
      const createdChats = [];
      for (const chatData of chatsData) {
        const chat = await prisma.workspace_chats.create({
          data: chatData,
        });
        createdChats.push(chat);
      }
      return { chats: createdChats, message: null };
    } catch (error) {
      console.error(errorMessage(error));
      return { chats: null, message: errorMessage(error) };
    }
  },
  upsert: async function (chatId: number | null = null, data: ChatInput) {
    try {
      const payload = {
        workspaceId: data.workspaceId,
        response: safeJSONStringify(data.response),
        user_id: data.user?.id || null,
        thread_id: data.threadId,
        api_session_id: data.apiSessionId,
        include: data.include,
      };

      const chat = await prisma.workspace_chats.upsert({
        where: {
          id: Number(chatId),
          user_id: data.user?.id || null,
        },
        // On updates, we already have the prompt so we don't need to set it again.
        update: { ...payload, lastUpdatedAt: new Date() },

        // On creates, we need to set the prompt or else record will fail.
        create: { ...payload, prompt: data.prompt },
      });
      return { chat, message: null };
    } catch (error) {
      console.error(errorMessage(error));
      return { chat: null, message: errorMessage(error) };
    }
  },
};

export { WorkspaceChats };
