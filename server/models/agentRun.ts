import { randomUUID } from "node:crypto";
import type { agent_runs, Prisma } from "@prisma/client";
import prisma from "../utils/prisma/index.js";
import { safeJsonParse } from "../utils/http/index.js";
import { withPrismaRetry } from "../utils/prismaRetry.ts";
import { safeJSONStringify } from "../utils/helpers/chat/responses.js";

interface Conversation {
  workspaceId: number;
  threadId?: number | null;
  userId?: number | null;
}
interface NewRun extends Conversation {
  id?: string | null;
  agentId?: number | null;
  source?: string;
  mode?: string;
  prompt: string;
  attachments?: unknown[];
  configuration?: Record<string, unknown>;
  runtimeKey?: string;
  runtimeVersion?: number;
  runtimeSnapshot?: Record<string, unknown>;
  parentRunId?: string | null;
  policySnapshot?: Record<string, unknown>;
}
type JsonField =
  "attachments" | "configuration" | "runtimeSnapshot" | "policySnapshot";
type RunUpdate = Omit<Prisma.agent_runsUncheckedUpdateManyInput, JsonField> &
  Partial<Record<JsonField, unknown>>;
function readObject(encoded: string): Record<string, unknown> {
  const value = safeJsonParse(encoded, {});
  return value && typeof value === "object" && !Array.isArray(value)
    ? { ...value }
    : {};
}

const TERMINAL_STATUSES = new Set([
  "completed",
  "partial",
  "failed",
  "cancelled",
]);

function normalizeRun(run: agent_runs | null) {
  if (!run) return null;
  return {
    ...run,
    attachments: safeJsonParse(run.attachments, []),
    configuration: readObject(run.configuration),
    runtimeKey: run.runtimeKey || "governed-agent",
    runtimeVersion: Number(run.runtimeVersion) || 1,
    runtimeSnapshot: safeJsonParse(run.runtimeSnapshot, {}),
    policySnapshot: safeJsonParse(run.policySnapshot, {}),
  };
}

const AgentRun = {
  TERMINAL_STATUSES,

  create: async function ({
    id = null,
    workspaceId,
    threadId = null,
    userId = null,
    agentId = null,
    source = "workspace",
    mode = "automatic",
    prompt,
    attachments = [],
    configuration = {},
    runtimeKey = "default-react",
    runtimeVersion = 1,
    runtimeSnapshot = {},
    parentRunId = null,
    policySnapshot = {},
  }: NewRun) {
    const runId = id || randomUUID();
    const run = await withPrismaRetry(() =>
      prisma.agent_runs.create({
        data: {
          id: runId,
          workspace_id: Number(workspaceId),
          thread_id: threadId ? Number(threadId) : null,
          user_id: userId ? Number(userId) : null,
          agent_id: agentId ? Number(agentId) : null,
          source,
          mode,
          prompt: String(prompt),
          attachments: JSON.stringify(attachments || []),
          configuration: JSON.stringify(configuration || {}),
          runtimeKey,
          runtimeVersion: Number(runtimeVersion) || 1,
          runtimeSnapshot: JSON.stringify(runtimeSnapshot || {}),
          parent_run_id: parentRunId ? String(parentRunId) : null,
          policySnapshot: JSON.stringify(policySnapshot || {}),
          checkpointThreadId:
            runtimeKey === "evidence-research"
              ? `custom:${Number(runtimeVersion) || 1}:${runId}`
              : `agent-run:${runId}`,
        },
      })
    );
    return normalizeRun(run);
  },

  get: async function (id: string) {
    return normalizeRun(
      await prisma.agent_runs.findUnique({ where: { id: String(id) } })
    );
  },

  update: async function (
    id: string,
    data: RunUpdate = {},
    { onlyActive = false } = {}
  ) {
    const {
      attachments,
      configuration,
      runtimeSnapshot,
      policySnapshot,
      ...columns
    } = data;
    const updates: Prisma.agent_runsUncheckedUpdateManyInput = {
      ...columns,
      lastUpdatedAt: new Date(),
    };
    if (Object.hasOwn(data, "attachments"))
      updates.attachments = JSON.stringify(attachments || []);
    if (Object.hasOwn(data, "configuration"))
      updates.configuration = JSON.stringify(configuration || {});
    if (Object.hasOwn(data, "runtimeSnapshot"))
      updates.runtimeSnapshot = JSON.stringify(runtimeSnapshot || {});
    if (Object.hasOwn(data, "policySnapshot"))
      updates.policySnapshot = JSON.stringify(policySnapshot || {});
    if (onlyActive) {
      const changed = await withPrismaRetry(() =>
        prisma.agent_runs.updateMany({
          where: {
            id: String(id),
            status: { notIn: [...TERMINAL_STATUSES] },
          },
          data: updates,
        })
      );
      return changed.count ? this.get(id) : null;
    }
    return normalizeRun(
      await withPrismaRetry(() =>
        prisma.agent_runs.update({
          where: { id: String(id) },
          data: updates,
        })
      )
    );
  },

  // The conditional update locks the run until both its terminal state and chat
  // are committed. A late worker or a second cancel cannot save another reply.
  finalizeWithResponse: async function (
    id: string,
    {
      response,
      status,
      terminationReason,
      error = null,
      recoverCancelled = false,
    }: {
      response: { text: string; [key: string]: unknown };
      status: string;
      terminationReason: string | null;
      error?: string | null;
      recoverCancelled?: boolean;
    }
  ) {
    if (!TERMINAL_STATUSES.has(status))
      throw new Error("An Agent response requires a terminal status.");
    if (recoverCancelled && status !== "cancelled")
      throw new Error("Only cancelled Agent runs can be recovered.");
    return withPrismaRetry(() =>
      prisma.$transaction(
        async (tx) => {
          const changed = await tx.agent_runs.updateMany({
            where: {
              id: String(id),
              ...(recoverCancelled
                ? { status: "cancelled", finalResponse: null }
                : { status: { notIn: [...TERMINAL_STATUSES] } }),
            },
            data: {
              status,
              phase: "complete",
              terminationReason,
              error,
              finalResponse: response.text,
              lastUpdatedAt: new Date(),
              ...(!recoverCancelled ? { completedAt: new Date() } : {}),
            },
          });
          if (!changed.count) return null;
          const run = normalizeRun(
            await tx.agent_runs.findUnique({ where: { id: String(id) } })
          );
          if (!run)
            throw new Error("Agent run disappeared during finalization.");
          let chat = null;
          if (run.configuration?.persistChat !== false) {
            // Older versions could save a chat without setting finalResponse.
            // Keep that existing record, including any user edits or deletions.
            if (recoverCancelled) {
              chat = await tx.workspace_chats.findFirst({
                where: {
                  workspaceId: run.workspace_id,
                  thread_id: run.thread_id,
                  response: {
                    contains: `"agentRunId":${JSON.stringify(run.id)}`,
                  },
                },
              });
            }
            if (!chat) {
              chat = await tx.workspace_chats.create({
                data: {
                  workspaceId: run.workspace_id,
                  thread_id: run.thread_id,
                  user_id: run.user_id,
                  prompt: run.prompt,
                  response: safeJSONStringify(response),
                  include:
                    typeof run.configuration.include === "boolean"
                      ? run.configuration.include
                      : true,
                  api_session_id:
                    typeof run.configuration.apiSessionId === "string"
                      ? run.configuration.apiSessionId || null
                      : null,
                  ...(recoverCancelled ? { createdAt: run.createdAt } : {}),
                },
              });
            } else {
              const { text } = readObject(chat.response);
              run.finalResponse = typeof text === "string" ? text : "";
              await tx.agent_runs.update({
                where: { id: run.id },
                data: { finalResponse: run.finalResponse },
              });
            }
          }
          return { run, chat };
        },
        { maxWait: 30_000, timeout: 60_000 }
      )
    );
  },

  activeForConversation: async function ({
    workspaceId,
    threadId,
    userId,
  }: Conversation) {
    const run = await prisma.agent_runs.findFirst({
      where: {
        workspace_id: Number(workspaceId),
        thread_id: threadId ? Number(threadId) : null,
        // A thread already identifies the conversation. Keeping the viewer's
        // user_id in this query prevents another workspace member (including
        // an admin) from reconnecting to the thread owner's active run.
        ...(threadId ? {} : { user_id: userId ? Number(userId) : null }),
        status: {
          in: [
            "queued",
            "running",
            "waiting_for_input",
            "waiting_for_approval",
          ],
        },
      },
      orderBy: { createdAt: "desc" },
    });
    return normalizeRun(run);
  },

  queued: async function (take = 20) {
    const rows = await prisma.agent_runs.findMany({
      where: { status: "queued" },
      orderBy: { createdAt: "asc" },
      take,
    });
    return rows.map(normalizeRun);
  },

  deleteForWorkspace: async function (workspaceId: number) {
    const parsed = Number(workspaceId);
    if (!Number.isInteger(parsed) || parsed < 1) return 0;
    const result = await withPrismaRetry(() =>
      prisma.agent_runs.deleteMany({ where: { workspace_id: parsed } })
    );
    return result.count;
  },

  claim: async function (id: string, owner: string, leaseMs = 30_000) {
    const now = new Date();
    const leaseExpiresAt = new Date(now.getTime() + leaseMs);
    const claimed = await withPrismaRetry(() =>
      prisma.agent_runs.updateMany({
        where: {
          id: String(id),
          status: { in: ["queued", "running"] },
          OR: [
            { leaseOwner: null },
            { leaseOwner: String(owner) },
            { leaseExpiresAt: { lt: now } },
          ],
        },
        data: {
          leaseOwner: String(owner),
          leaseExpiresAt,
          heartbeatAt: now,
        },
      })
    );
    if (!claimed.count) return null;
    return this.get(id);
  },

  heartbeat: async function (id: string, owner: string, leaseMs = 30_000) {
    const now = new Date();
    const updated = await withPrismaRetry(() =>
      prisma.agent_runs.updateMany({
        where: { id: String(id), leaseOwner: String(owner) },
        data: {
          heartbeatAt: now,
          leaseExpiresAt: new Date(now.getTime() + leaseMs),
        },
      })
    );
    return updated.count === 1;
  },

  releaseLease: async function (id: string, owner: string | null = null) {
    await withPrismaRetry(() =>
      prisma.agent_runs.updateMany({
        where: {
          id: String(id),
          ...(owner ? { leaseOwner: String(owner) } : {}),
        },
        data: { leaseOwner: null, leaseExpiresAt: null, heartbeatAt: null },
      })
    );
  },

  reclaimable: async function (take = 100) {
    const now = new Date();
    const rows = await prisma.agent_runs.findMany({
      where: {
        OR: [
          { status: "queued" },
          { status: "running", leaseExpiresAt: { lt: now } },
          { status: "running", leaseExpiresAt: null },
        ],
      },
      orderBy: { createdAt: "asc" },
      take,
    });
    return rows.map(normalizeRun);
  },

  isTerminal(status: string) {
    return TERMINAL_STATUSES.has(status);
  },
};

export { AgentRun, normalizeRun };
