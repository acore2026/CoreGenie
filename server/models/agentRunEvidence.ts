import type { agent_run_evidence } from "@prisma/client";
import prisma from "../utils/prisma/index.ts";
import { safeJsonParse } from "../utils/http/index.ts";

type EvidenceInput = Pick<agent_run_evidence, "id"> &
  Partial<
    Pick<
      agent_run_evidence,
      "kind" | "title" | "uri" | "excerpt" | "usedInFinal"
    >
  > & { toolExecutionId?: string | null; metadata?: unknown };

function normalizeEvidence(row: agent_run_evidence | null) {
  if (!row) return null;
  return { ...row, metadata: safeJsonParse(row.metadata, {}) };
}

const AgentRunEvidence = {
  list: async function (runId: string) {
    const rows = await prisma.agent_run_evidence.findMany({
      where: { run_id: String(runId) },
      orderBy: { createdAt: "asc" },
    });
    return rows.map(normalizeEvidence);
  },

  upsertMany: async function (
    runId: string,
    taskId: string | null,
    evidence: EvidenceInput[] = []
  ) {
    const rows = [];
    for (const item of evidence) {
      const row = await prisma.agent_run_evidence.upsert({
        where: { id: String(item.id) },
        create: {
          id: String(item.id),
          run_id: String(runId),
          task_id: taskId || null,
          tool_execution_id: item.toolExecutionId || null,
          kind: item.kind || "tool",
          title: item.title || "Evidence",
          uri: item.uri || null,
          excerpt: String(item.excerpt || ""),
          metadata: JSON.stringify(item.metadata || {}),
          usedInFinal: Boolean(item.usedInFinal),
        },
        update: {
          excerpt: String(item.excerpt || ""),
          metadata: JSON.stringify(item.metadata || {}),
          usedInFinal: Boolean(item.usedInFinal),
        },
      });
      rows.push(normalizeEvidence(row));
    }
    return rows;
  },

  markUsed: async function (ids: string[] = []) {
    if (!ids.length) return;
    await prisma.agent_run_evidence.updateMany({
      where: { id: { in: ids.map(String) } },
      data: { usedInFinal: true },
    });
  },
};

export { AgentRunEvidence, normalizeEvidence };
