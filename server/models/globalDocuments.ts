import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import prisma from "../utils/prisma/index.ts";
import { errorMessage } from "../utils/errors/message.ts";
import { getVectorDbClass } from "../utils/helpers/index.ts";
import { fileData } from "../utils/files/index.ts";
import { EventLogs } from "./eventLogs.ts";
import { SystemSettings } from "./systemSettings.ts";
import { canDeleteGlobalDocument } from "../utils/globalKnowledgeAccess.ts";
import {
  GLOBAL_KNOWLEDGE_NAMESPACE,
  removeGlobalKnowledgeSource,
} from "../utils/globalKnowledge.ts";

const GlobalDocument = {
  all: async function () {
    return prisma.global_documents.findMany({ orderBy: { createdAt: "desc" } });
  },

  get: async function (clause: Prisma.global_documentsWhereInput = {}) {
    return prisma.global_documents.findFirst({ where: clause });
  },

  addDocuments: async function (
    additions: string[] = [],
    userId: number | null = null,
    sourceFile: {
      originalName: string;
      storageName: string;
      [key: string]: unknown;
    } | null = null
  ) {
    const VectorDb = getVectorDbClass();
    const embedded = [];
    const failedToEmbed = [];
    const errors = new Set();

    for (const docpath of additions) {
      if (await this.get({ docpath })) {
        embedded.push(docpath);
        continue;
      }
      const data = await fileData(docpath);
      if (!data) {
        failedToEmbed.push(docpath);
        errors.add("无法读取处理后的文档。");
        continue;
      }

      const docId = randomUUID();
      const { pageContent: _pageContent, ...metadata } = data;
      const globalData = {
        ...data,
        ragScope: "global",
        docSource: data.docSource || "global-knowledge",
      };
      const { vectorized, error } = await VectorDb.addDocumentToNamespace(
        GLOBAL_KNOWLEDGE_NAMESPACE,
        { ...globalData, docId },
        docpath
      );
      if (!vectorized) {
        failedToEmbed.push(metadata?.title || docpath);
        errors.add(error || "文档嵌入失败。");
        continue;
      }

      try {
        await prisma.global_documents.create({
          data: {
            docId,
            filename: docpath.split(/[/\\]/).pop() ?? "",
            docpath,
            metadata: JSON.stringify({
              ...metadata,
              ragScope: "global",
              ...(sourceFile
                ? { sourceFile, title: sourceFile.originalName }
                : {}),
            }),
            createdBy: userId,
          },
        });
        embedded.push(docpath);
      } catch (error) {
        await VectorDb.deleteDocumentFromNamespace(
          GLOBAL_KNOWLEDGE_NAMESPACE,
          docId
        );
        await prisma.document_vectors.deleteMany({ where: { docId } });
        failedToEmbed.push(metadata?.title || docpath);
        errors.add(errorMessage(error));
      }
    }

    await EventLogs.logEvent(
      "global_documents_added",
      { numberOfDocumentsAdded: embedded.length },
      userId
    );
    return { failedToEmbed, errors: [...errors], embedded };
  },

  delete: async function (id: number, userId: number | null = null) {
    const document = await this.get({ id: Number(id) });
    if (!document) return false;
    const multiUserMode = userId
      ? true
      : await SystemSettings.isMultiUserMode();
    if (!canDeleteGlobalDocument(document, userId, multiUserMode)) {
      throw Object.assign(new Error("只能删除自己上传的资料。"), {
        code: "GLOBAL_DOCUMENT_FORBIDDEN",
      });
    }
    let sourceFile = null;
    try {
      sourceFile = JSON.parse(document.metadata || "{}").sourceFile || null;
    } catch {}
    const VectorDb = getVectorDbClass();
    const removed = await VectorDb.deleteDocumentFromNamespace(
      GLOBAL_KNOWLEDGE_NAMESPACE,
      document.docId
    );
    if (removed === false) throw new Error("无法从公共知识库移除文档向量。");
    await prisma.$transaction([
      prisma.document_vectors.deleteMany({ where: { docId: document.docId } }),
      prisma.global_documents.delete({ where: { id: document.id } }),
    ]);
    if (sourceFile?.storageName) {
      const sourceStillUsed = (await this.all()).some((item) => {
        try {
          return (
            JSON.parse(item.metadata || "{}").sourceFile?.storageName ===
            sourceFile.storageName
          );
        } catch {
          return false;
        }
      });
      if (!sourceStillUsed)
        await removeGlobalKnowledgeSource(sourceFile.storageName).catch(
          (error) =>
            console.error(
              "Failed to remove global knowledge source:",
              errorMessage(error)
            )
        );
    }
    await EventLogs.logEvent(
      "global_document_removed",
      { documentName: document.filename },
      userId
    );
    return true;
  },
};

export { GlobalDocument };
