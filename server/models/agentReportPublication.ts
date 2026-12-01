import type { agent_report_publications } from "@prisma/client";
import prisma from "../utils/prisma/index.ts";
import { safeJsonParse } from "../utils/http/index.ts";

type PublicationInput = Pick<
  agent_report_publications,
  "id" | "sourcePath" | "contentHash" | "title"
> & { runId: string; workspaceId: number; metadata?: unknown };

function normalize(row: agent_report_publications | null) {
  if (!row) return null;
  return { ...row, metadata: safeJsonParse(row.metadata, {}) };
}

const AgentReportPublication = {
  get: async function (runId: string, sourcePath: string) {
    return normalize(
      await prisma.agent_report_publications.findUnique({
        where: {
          run_id_sourcePath: {
            run_id: String(runId),
            sourcePath: String(sourcePath),
          },
        },
      })
    );
  },

  begin: async function ({
    id,
    runId,
    workspaceId,
    sourcePath,
    contentHash,
    title,
    metadata = {},
  }: PublicationInput) {
    return normalize(
      await prisma.agent_report_publications.upsert({
        where: {
          run_id_sourcePath: {
            run_id: String(runId),
            sourcePath: String(sourcePath),
          },
        },
        create: {
          id: String(id),
          run_id: String(runId),
          workspace_id: Number(workspaceId),
          sourcePath: String(sourcePath),
          contentHash: String(contentHash),
          title: String(title),
          status: "publishing",
          metadata: JSON.stringify(metadata || {}),
        },
        update: {
          status: "publishing",
          error: null,
          lastUpdatedAt: new Date(),
        },
      })
    );
  },

  complete: async function (
    id: string,
    { documentId, documentPath }: { documentId: number; documentPath: string }
  ) {
    return normalize(
      await prisma.agent_report_publications.update({
        where: { id: String(id) },
        data: {
          status: "published",
          documentId: Number(documentId),
          documentPath: String(documentPath),
          error: null,
          lastUpdatedAt: new Date(),
        },
      })
    );
  },

  fail: async function (id: string, error: unknown) {
    return normalize(
      await prisma.agent_report_publications.update({
        where: { id: String(id) },
        data: {
          status: "failed",
          error: String(error || "Publication failed").slice(0, 4_000),
          lastUpdatedAt: new Date(),
        },
      })
    );
  },

  forRun: async function (runId: string, { publishedOnly = true } = {}) {
    const rows = await prisma.agent_report_publications.findMany({
      where: {
        run_id: String(runId),
        ...(publishedOnly ? { status: "published" } : {}),
      },
      orderBy: { createdAt: "asc" },
    });
    return rows.map(normalize).filter((row) => row !== null);
  },
};

export { AgentReportPublication, normalize as normalizePublication };
