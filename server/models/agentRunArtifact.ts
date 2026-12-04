import type { agent_run_artifacts } from "@prisma/client";
import prisma from "../utils/prisma/index.ts";
import { randomUUID as uuidv4 } from "node:crypto";
import { safeJsonParse } from "../utils/http/index.ts";
import { createHash } from "node:crypto";

import { resultFile } from "../agent-system/resultFile.ts";

type ArtifactInput = { description: string } & Partial<
  Pick<
    agent_run_artifacts,
    "id" | "kind" | "mimeType" | "storagePath" | "byteSize" | "content"
  >
> & {
    runId: string;
    taskId?: string | null;
    metadata?: Record<string, unknown>;
  };

function normalizeArtifact(row: agent_run_artifacts | null) {
  if (!row) return null;
  return { ...row, metadata: safeJsonParse(row.metadata, {}) };
}

const AgentRunArtifact = {
  // Stable identity keeps appends, retries and concurrent workers on one card.
  registerWorkspaceOutput: async function (
    data: ArtifactInput & { storagePath: string; kind: string }
  ) {
    const id =
      data.id ??
      createHash("sha256")
        .update(`${data.runId}\0${data.storagePath}`)
        .digest("hex");
    const { description } = resultFile.parse({
      path: data.storagePath,
      description: data.description,
    });
    const values = {
      kind: data.kind,
      title: description,
      mimeType: data.mimeType,
      byteSize: data.byteSize,
      metadata: JSON.stringify({ ...data.metadata, description }),
    };
    return normalizeArtifact(
      await prisma.agent_run_artifacts.upsert({
        where: { id },
        create: {
          id,
          run_id: String(data.runId),
          task_id: data.taskId || null,
          storagePath: data.storagePath,
          ...values,
        },
        update: values,
      })
    );
  },
  create: async function ({
    id = uuidv4(),
    runId,
    taskId = null,
    kind = "workspaceFile",
    description,
    mimeType = null,
    storagePath,
    content = null,
    metadata = {},
    byteSize = 0,
  }: ArtifactInput) {
    const label = resultFile.parse({
      path: storagePath || id,
      description,
    }).description;
    return normalizeArtifact(
      await prisma.agent_run_artifacts.create({
        data: {
          id: String(id),
          run_id: String(runId),
          task_id: taskId ? String(taskId) : null,
          kind: String(kind),
          title: label,
          mimeType: mimeType ? String(mimeType) : null,
          storagePath: storagePath ? String(storagePath) : null,
          content: content === null ? null : String(content),
          metadata: JSON.stringify({ ...metadata, description: label }),
          byteSize: Math.max(0, Number(byteSize) || 0),
        },
      })
    );
  },

  outputExecutionsForRun(runId: string) {
    return prisma.agent_tool_executions.findMany({
      where: {
        run_id: String(runId),
        tool_id: {
          in: [
            "filesystem.write",
            "bash",
            "python",
            "3gpp.download",
            "3gpp.convert-markdown",
          ],
        },
        status: { in: ["completed", "failed"] },
      },
      select: { tool_id: true, task_id: true, arguments: true, result: true },
      orderBy: { createdAt: "asc" },
    });
  },

  forRun: async function (runId: string) {
    const rows = await prisma.agent_run_artifacts.findMany({
      where: { run_id: String(runId) },
      orderBy: { createdAt: "asc" },
    });
    return rows.map(normalizeArtifact);
  },
};

export { AgentRunArtifact, normalizeArtifact };
