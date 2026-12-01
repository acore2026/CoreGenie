import type { Prisma } from "@prisma/client";
import prisma from "../utils/prisma/index.js";

const DocumentVectors = {
  bulkInsert: async function (
    vectorRecords: Prisma.document_vectorsCreateManyInput[] = []
  ) {
    if (vectorRecords.length === 0) return;

    try {
      const inserts = vectorRecords.map((record) =>
        prisma.document_vectors.create({
          data: {
            docId: record.docId,
            vectorId: record.vectorId,
          },
        })
      );
      await prisma.$transaction(inserts);
      return { documentsInserted: inserts.length };
    } catch (error) {
      console.error("Bulk insert failed", error);
      return { documentsInserted: 0 };
    }
  },

  where: async function (
    clause: Prisma.document_vectorsWhereInput = {},
    limit?: number
  ) {
    try {
      const results = await prisma.document_vectors.findMany({
        where: clause,
        take: limit || undefined,
      });
      return results;
    } catch (error) {
      console.error("Where query failed", error);
      return [];
    }
  },

  deleteForWorkspace: async function (workspaceId: number) {
    const { Document } = await import("./documents.js");
    const documents = await Document.forWorkspace(workspaceId);
    const docIds = [...new Set(documents.map((doc) => doc.docId))];

    try {
      await prisma.document_vectors.deleteMany({
        where: { docId: { in: docIds } },
      });
      return true;
    } catch (error) {
      console.error("Delete for workspace failed", error);
      return false;
    }
  },

  deleteIds: async function (ids: number[] = []) {
    try {
      await prisma.document_vectors.deleteMany({
        where: { id: { in: ids } },
      });
      return true;
    } catch (error) {
      console.error("Delete IDs failed", error);
      return false;
    }
  },

  delete: async function (clause: Prisma.document_vectorsWhereInput = {}) {
    try {
      await prisma.document_vectors.deleteMany({ where: clause });
      return true;
    } catch (error) {
      console.error("Delete failed", error);
      return false;
    }
  },
};

export { DocumentVectors };
