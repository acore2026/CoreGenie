import type { agent_run_commands } from "@prisma/client";
import prisma from "../utils/prisma/index.js";
import { safeJsonParse } from "../utils/http/index.js";
import { randomUUID as uuidv4 } from "node:crypto";
import { withPrismaRetry } from "../utils/prismaRetry.ts";

function normalizeCommand(row: agent_run_commands | null) {
  if (!row) return null;
  return {
    ...row,
    payload: safeJsonParse(row.payload, {}),
    result: safeJsonParse(row.result, row.result),
  };
}

const AgentRunCommand = {
  create: async function ({
    id = uuidv4(),
    runId,
    taskId = null,
    type,
    payload,
  }: {
    id?: string;
    runId: string;
    taskId?: string | null;
    type: string;
    payload?: unknown;
  }) {
    return normalizeCommand(
      await withPrismaRetry(() =>
        prisma.agent_run_commands.upsert({
          where: { id: String(id) },
          create: {
            id: String(id),
            run_id: String(runId),
            task_id: taskId || null,
            type: String(type),
            payload: JSON.stringify(payload || {}),
          },
          update: {},
        })
      )
    );
  },

  complete: async function (id: string, result: unknown = {}) {
    return normalizeCommand(
      await withPrismaRetry(() =>
        prisma.agent_run_commands.update({
          where: { id: String(id) },
          data: {
            status: "completed",
            result: JSON.stringify(result || {}),
            completedAt: new Date(),
          },
        })
      )
    );
  },
};

export { AgentRunCommand, normalizeCommand };
