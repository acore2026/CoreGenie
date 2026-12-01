import type { Prisma } from "@prisma/client";
import prisma from "../utils/prisma/index.js";
import { errorMessage } from "../utils/errors/message.ts";
const DocumentSyncRun = {
  statuses: {
    unknown: "unknown",
    exited: "exited",
    failed: "failed",
    success: "success",
  },

  save: async function (
    queueId: number | null = null,
    status: string | null = null,
    result: unknown = {}
  ) {
    try {
      if (!status || !Object.hasOwn(this.statuses, status))
        throw new Error(
          `DocumentSyncRun status ${status} is not a valid status.`
        );

      const run = await prisma.document_sync_executions.create({
        data: {
          queueId: Number(queueId),
          status: String(status),
          result: JSON.stringify(result),
        },
      });
      return run || null;
    } catch (error) {
      console.error(errorMessage(error));
      return null;
    }
  },

  get: async function (clause: Prisma.document_sync_executionsWhereInput = {}) {
    try {
      const queue = await prisma.document_sync_executions.findFirst({
        where: clause,
      });
      return queue || null;
    } catch (error) {
      console.error(errorMessage(error));
      return null;
    }
  },

  where: async function (
    clause: Prisma.document_sync_executionsWhereInput = {},
    limit: number | null = null,
    orderBy:
      Prisma.document_sync_executionsFindManyArgs["orderBy"] | null = null,
    include: Prisma.document_sync_executionsInclude | null = {}
  ) {
    try {
      const results = await prisma.document_sync_executions.findMany({
        where: clause,
        ...(limit !== null ? { take: limit } : {}),
        ...(orderBy !== null ? { orderBy } : {}),
        ...(include !== null ? { include } : {}),
      });
      return results;
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },

  count: async function (
    clause: Prisma.document_sync_executionsWhereInput = {},
    limit: number | null = null,
    orderBy: Prisma.document_sync_executionsFindManyArgs["orderBy"] = {}
  ) {
    try {
      const count = await prisma.document_sync_executions.count({
        where: clause,
        ...(limit !== null ? { take: limit } : {}),
        ...(orderBy !== null ? { orderBy } : {}),
      });
      return count;
    } catch (error) {
      console.error("FAILED TO COUNT DOCUMENTS.", errorMessage(error));
      return 0;
    }
  },

  delete: async function (
    clause: Prisma.document_sync_executionsWhereInput = {}
  ) {
    try {
      await prisma.document_sync_executions.deleteMany({ where: clause });
      return true;
    } catch (error) {
      console.error(errorMessage(error));
      return false;
    }
  },
};

export { DocumentSyncRun };
