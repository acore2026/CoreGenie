import { randomUUID } from "node:crypto";
import type {
  Prisma,
  workspace_chats,
  agent_response_feedback,
  agent_feedback_reasons,
} from "@prisma/client";
import prisma from "../utils/prisma/index.js";
import { safeJsonParse } from "../utils/http/index.ts";
type Reason = Pick<agent_feedback_reasons, "code" | "label">;
type ChatUpdate = Prisma.workspace_chatsUncheckedUpdateInput | null;

const VALID_RATINGS = new Set(["good", "neutral", "bad"]);
const MAX_COMMENT_LENGTH = 500;
const MAX_ACTIVE_REASONS = 12;
const MAX_REASON_CODE_LENGTH = 23;
const REASON_CODE_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function normalizeReason(reason: agent_feedback_reasons) {
  if (!reason) return null;
  return {
    id: reason.id,
    code: reason.code,
    label: reason.label,
    enabled: reason.enabled,
    sortOrder: reason.sortOrder,
  };
}

function normalizeFeedback(feedback: agent_response_feedback | null) {
  if (!feedback || feedback.deletedAt) return null;
  const value = safeJsonParse(feedback.reasons, []);
  const reasons = Array.isArray(value)
    ? value.filter(
        (item): item is Reason =>
          item &&
          typeof item.code === "string" &&
          typeof item.label === "string"
      )
    : [];
  return {
    rating: feedback.rating,
    reasonCodes: reasons.map((reason) => reason.code),
    reasons,
    comment: feedback.comment || "",
  };
}

const AgentFeedbackReason = {
  list: async function ({ enabledOnly = true } = {}) {
    const reasons = await prisma.agent_feedback_reasons.findMany({
      where: enabledOnly ? { enabled: true } : undefined,
      orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    });
    return reasons.map(normalizeReason);
  },

  getByCodes: async function (
    codes: string[] = [],
    { includeDisabled = false } = {}
  ) {
    const normalizedCodes = [...new Set(codes.map(String))];
    if (!normalizedCodes.length) return [];
    const reasons = await prisma.agent_feedback_reasons.findMany({
      where: {
        code: { in: normalizedCodes },
        ...(includeDisabled ? {} : { enabled: true }),
      },
      orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    });
    return reasons.map(normalizeReason);
  },

  create: async function ({
    code,
    label,
    createdBy = null,
  }: Reason & { createdBy?: number | null }) {
    const normalizedCode = String(code || "")
      .trim()
      .toLowerCase();
    const normalizedLabel = String(label || "").trim();
    if (
      !REASON_CODE_PATTERN.test(normalizedCode) ||
      normalizedCode.length > MAX_REASON_CODE_LENGTH
    )
      return {
        reason: null,
        error: `原因代码只能使用小写字母、数字和连字符，最多 ${MAX_REASON_CODE_LENGTH} 个字符。`,
      };
    if (!normalizedLabel || normalizedLabel.length > 40)
      return { reason: null, error: "原因名称需要为 1 至 40 个字符。" };
    const activeCount = await prisma.agent_feedback_reasons.count({
      where: { enabled: true },
    });
    if (activeCount >= MAX_ACTIVE_REASONS)
      return {
        reason: null,
        error: `最多启用 ${MAX_ACTIVE_REASONS} 个评价原因。`,
      };

    const last = await prisma.agent_feedback_reasons.findFirst({
      orderBy: [{ sortOrder: "desc" }, { id: "desc" }],
    });
    try {
      const reason = await prisma.agent_feedback_reasons.create({
        data: {
          code: normalizedCode,
          label: normalizedLabel,
          sortOrder: (last?.sortOrder || 0) + 10,
          createdBy: createdBy ? Number(createdBy) : null,
        },
      });
      return { reason: normalizeReason(reason), error: null };
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "P2002"
      )
        return { reason: null, error: "这个原因代码已经存在。" };
      throw error;
    }
  },

  update: async function (
    id: number,
    updates: Partial<
      Pick<agent_feedback_reasons, "label" | "enabled" | "sortOrder">
    > = {}
  ) {
    const current = await prisma.agent_feedback_reasons.findUnique({
      where: { id: Number(id) },
    });
    if (!current) return { reason: null, error: "评价原因不存在。" };

    const data: Prisma.agent_feedback_reasonsUpdateInput = {
      lastUpdatedAt: new Date(),
    };
    if (Object.hasOwn(updates, "label")) {
      const label = String(updates.label || "").trim();
      if (!label || label.length > 40)
        return { reason: null, error: "原因名称需要为 1 至 40 个字符。" };
      data.label = label;
    }
    if (Object.hasOwn(updates, "sortOrder")) {
      const sortOrder = Number(updates.sortOrder);
      if (!Number.isInteger(sortOrder))
        return { reason: null, error: "排序值无效。" };
      data.sortOrder = sortOrder;
    }
    if (Object.hasOwn(updates, "enabled")) {
      if (current.code === "other" && updates.enabled === false)
        return { reason: null, error: "“其他”不能停用。" };
      if (!current.enabled && updates.enabled === true) {
        const activeCount = await prisma.agent_feedback_reasons.count({
          where: { enabled: true },
        });
        if (activeCount >= MAX_ACTIVE_REASONS)
          return {
            reason: null,
            error: `最多启用 ${MAX_ACTIVE_REASONS} 个评价原因。`,
          };
      }
      data.enabled = Boolean(updates.enabled);
    }

    const reason = await prisma.agent_feedback_reasons.update({
      where: { id: current.id },
      data,
    });
    return { reason: normalizeReason(reason), error: null };
  },
};

const AgentResponseFeedback = {
  get: async function (id: string) {
    return prisma.agent_response_feedback.findUnique({
      where: { id: String(id) },
    });
  },

  getRecordForChat: async function (chatId: number) {
    return prisma.agent_response_feedback.findUnique({
      where: { chat_id: Number(chatId) },
    });
  },

  getForChat: async function (chatId: number) {
    return normalizeFeedback(await this.getRecordForChat(chatId));
  },

  whereChatIds: async function (chatIds: number[] = []) {
    const ids = [...new Set(chatIds.map(Number).filter(Number.isInteger))];
    if (!ids.length) return new Map();
    const rows = await prisma.agent_response_feedback.findMany({
      where: { chat_id: { in: ids }, deletedAt: null },
    });
    return new Map(rows.map((row) => [row.chat_id, normalizeFeedback(row)]));
  },

  upsert: async function ({
    chat,
    runId,
    agentId = null,
    rating,
    reasons = [],
    comment = "",
    chatUpdate = null,
  }: {
    chat: Pick<workspace_chats, "id" | "workspaceId" | "user_id">;
    runId: string;
    agentId?: number | null;
    rating: string;
    reasons?: Reason[];
    comment?: string;
    chatUpdate?: ChatUpdate;
  }) {
    const reasonSnapshot = reasons.map(({ code, label }) => ({ code, label }));
    const now = new Date();
    const save = async (database: Prisma.TransactionClient) => {
      const feedback = await database.agent_response_feedback.upsert({
        where: { chat_id: Number(chat.id) },
        create: {
          id: randomUUID(),
          chat_id: Number(chat.id),
          run_id: String(runId),
          workspace_id: Number(chat.workspaceId),
          user_id: chat.user_id ? Number(chat.user_id) : null,
          agent_id: agentId ? Number(agentId) : null,
          rating,
          reasons: JSON.stringify(reasonSnapshot),
          comment: comment || null,
          syncStatus: "pending",
        },
        update: {
          run_id: String(runId),
          agent_id: agentId ? Number(agentId) : null,
          rating,
          reasons: JSON.stringify(reasonSnapshot),
          comment: comment || null,
          deletedAt: null,
          syncStatus: "pending",
          syncError: null,
          lastUpdatedAt: now,
        },
      });
      if (chatUpdate)
        await database.workspace_chats.update({
          where: { id: Number(chat.id) },
          data: chatUpdate,
        });
      return feedback;
    };
    const feedback = chatUpdate
      ? await prisma.$transaction(save)
      : await save(prisma);
    return { record: feedback, feedback: normalizeFeedback(feedback) };
  },

  remove: async function (
    chatId: number,
    { chatUpdate = null }: { chatUpdate?: ChatUpdate } = {}
  ) {
    const remove = async (database: Prisma.TransactionClient) => {
      const existing = await database.agent_response_feedback.findUnique({
        where: { chat_id: Number(chatId) },
      });
      const feedback = existing
        ? await database.agent_response_feedback.update({
            where: { chat_id: Number(chatId) },
            data: {
              deletedAt: new Date(),
              syncStatus: "pending",
              syncError: null,
              lastUpdatedAt: new Date(),
            },
          })
        : null;
      if (chatUpdate)
        await database.workspace_chats.update({
          where: { id: Number(chatId) },
          data: chatUpdate,
        });
      return feedback;
    };
    return chatUpdate ? prisma.$transaction(remove) : remove(prisma);
  },

  pending: async function (take = 50) {
    return prisma.agent_response_feedback.findMany({
      where: { syncStatus: { in: ["pending", "error"] } },
      orderBy: { lastUpdatedAt: "asc" },
      take,
    });
  },

  markSynced: async function (id: string) {
    return prisma.agent_response_feedback.update({
      where: { id: String(id) },
      data: {
        syncStatus: "synced",
        syncError: null,
        syncedAt: new Date(),
        lastUpdatedAt: new Date(),
      },
    });
  },

  markSyncError: async function (id: string, error: unknown) {
    return prisma.agent_response_feedback.update({
      where: { id: String(id) },
      data: {
        syncStatus: "error",
        syncAttempts: { increment: 1 },
        syncError: String(error || "Langfuse sync failed").slice(0, 1_000),
        lastUpdatedAt: new Date(),
      },
    });
  },
};

export {
  AgentFeedbackReason,
  AgentResponseFeedback,
  MAX_ACTIVE_REASONS,
  MAX_COMMENT_LENGTH,
  MAX_REASON_CODE_LENGTH,
  REASON_CODE_PATTERN,
  VALID_RATINGS,
  normalizeFeedback,
};
