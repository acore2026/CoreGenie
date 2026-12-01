import { randomUUID } from "node:crypto";
import { getVectorDbClass } from "../utils/helpers/index.ts";
import type { Prisma } from "@prisma/client";
import prisma from "../utils/prisma/index.ts";
import { errorMessage } from "../utils/errors/message.ts";
import { EventLogs } from "./eventLogs.ts";
import { safeJsonParse } from "../utils/http/index.ts";
import type { workspace_documents, workspaces } from "@prisma/client";

type DocumentWorkspace = Pick<workspaces, "id" | "slug" | "name">;
declare global {
  var __embeddingProgress: {
    workspaceSlug: string;
    filename: string;
    userId: number | null;
  } | null;
}

const Document = {
  writable: ["pinned", "watched", "lastUpdatedAt"],
  parseDocumentTypeAndSource: function (
    document: Pick<workspace_documents, "metadata">
  ) {
    const metadata = safeJsonParse(document.metadata, null);
    if (
      !metadata ||
      typeof metadata !== "object" ||
      !("chunkSource" in metadata) ||
      typeof metadata.chunkSource !== "string"
    )
      return { metadata: null, type: null, source: null };

    // Parse the correct type of source and its original source path.
    const idx = metadata.chunkSource.indexOf("://");
    const [type, source] = [
      metadata.chunkSource.slice(0, idx),
      metadata.chunkSource.slice(idx + 3),
    ];
    return { metadata, type, source: this._stripSource(source, type) };
  },

  forWorkspace: async function (workspaceId: number | null = null) {
    if (!workspaceId) return [];
    return await prisma.workspace_documents.findMany({
      where: { workspaceId },
    });
  },

  delete: async function (clause: Prisma.workspace_documentsWhereInput = {}) {
    try {
      await prisma.workspace_documents.deleteMany({ where: clause });
      return true;
    } catch (error) {
      console.error(errorMessage(error));
      return false;
    }
  },

  get: async function (clause: Prisma.workspace_documentsWhereInput = {}) {
    try {
      const document = await prisma.workspace_documents.findFirst({
        where: clause,
      });
      return document || null;
    } catch (error) {
      console.error(errorMessage(error));
      return null;
    }
  },

  where: async function (
    clause: Prisma.workspace_documentsWhereInput = {},
    limit: number | null = null,
    orderBy: Prisma.workspace_documentsFindManyArgs["orderBy"] | null = null,
    include: Prisma.workspace_documentsInclude | null = null,
    select: Prisma.workspace_documentsSelect | null = null
  ) {
    try {
      const results = await prisma.workspace_documents.findMany({
        where: clause,
        ...(limit !== null ? { take: limit } : {}),
        ...(orderBy !== null ? { orderBy } : {}),
        ...(include !== null ? { include } : {}),
        ...(select !== null ? { select: { ...select } } : {}),
      });
      return results;
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },

  addDocuments: async function (
    workspace: DocumentWorkspace,
    additions: string[] = [],
    userId: number | null = null
  ) {
    const VectorDb = getVectorDbClass();
    const embedded: string[] = [];
    if (additions.length === 0) return { failed: [], embedded };
    const { fileData } = await import("../utils/files/index.ts");
    const { emitProgress } = await import("../utils/EmbeddingWorkerManager.ts");
    const failedToEmbed = [];
    const errors = new Set<string>();

    emitProgress(workspace.slug, {
      type: "batch_starting",
      workspaceSlug: workspace.slug,
      userId,
      filenames: additions,
      totalDocs: additions.length,
    });

    for (const [index, path] of additions.entries()) {
      const docProgress = {
        workspaceSlug: workspace.slug,
        userId,
        filename: path,
        docIndex: index,
        totalDocs: additions.length,
      };

      const data = await fileData(path);
      if (!data) {
        emitProgress(workspace.slug, {
          type: "doc_failed",
          ...docProgress,
          error: "Failed to load file data",
        });
        continue;
      }

      const docId = randomUUID();
      const { pageContent: _pageContent, ...metadata } = data;
      const newDoc = {
        docId,
        filename: path.split(/[/\\]/).pop() ?? "",
        docpath: path,
        workspaceId: workspace.id,
        metadata: JSON.stringify(metadata),
      };

      emitProgress(workspace.slug, { type: "doc_starting", ...docProgress });

      global.__embeddingProgress = {
        workspaceSlug: workspace.slug,
        filename: path,
        userId,
      };

      const { vectorized, error } = await VectorDb.addDocumentToNamespace(
        workspace.slug,
        { ...data, docId },
        path
      );

      if (!vectorized) {
        console.error(
          "Failed to vectorize",
          metadata?.title || newDoc.filename
        );
        failedToEmbed.push(metadata?.title || newDoc.filename);
        errors.add(error || "Failed to embed the document.");
        emitProgress(workspace.slug, {
          type: "doc_failed",
          ...docProgress,
          error: error || "Unknown error",
        });
        continue;
      }

      try {
        await prisma.workspace_documents.create({ data: newDoc });
        embedded.push(path);
        emitProgress(workspace.slug, {
          type: "doc_complete",
          ...docProgress,
        });
      } catch (error) {
        console.error(errorMessage(error));
        emitProgress(workspace.slug, {
          type: "doc_failed",
          ...docProgress,
          error: "Failed to save document record",
        });
      }
    }

    global.__embeddingProgress = null;

    emitProgress(workspace.slug, {
      type: "all_complete",
      workspaceSlug: workspace.slug,
      userId,
      totalDocs: additions.length,
      embedded: embedded.length,
      failed: failedToEmbed.length,
    });

    await EventLogs.logEvent(
      "workspace_documents_added",
      {
        workspaceName: workspace?.name || "Unknown Workspace",
        numberOfDocumentsAdded: additions.length,
      },
      userId
    );
    return { failedToEmbed, errors: Array.from(errors), embedded };
  },

  removeDocuments: async function (
    workspace: DocumentWorkspace,
    removals: string[] = [],
    userId: number | null = null
  ) {
    const VectorDb = getVectorDbClass();
    if (removals.length === 0) return;

    for (const path of removals) {
      const document = await this.get({
        docpath: path,
        workspaceId: workspace.id,
      });
      if (!document) continue;
      await VectorDb.deleteDocumentFromNamespace(
        workspace.slug,
        document.docId
      );

      try {
        await prisma.workspace_documents.delete({
          where: { id: document.id, workspaceId: workspace.id },
        });
        await prisma.document_vectors.deleteMany({
          where: { docId: document.docId },
        });
      } catch (error) {
        console.error(errorMessage(error));
      }
    }

    await EventLogs.logEvent(
      "workspace_documents_removed",
      {
        workspaceName: workspace?.name || "Unknown Workspace",
        numberOfDocuments: removals.length,
      },
      userId
    );
    return true;
  },

  count: async function (
    clause: Prisma.workspace_documentsWhereInput = {},
    limit: number | null = null
  ) {
    try {
      const count = await prisma.workspace_documents.count({
        where: clause,
        ...(limit !== null ? { take: limit } : {}),
      });
      return count;
    } catch (error) {
      console.error("FAILED TO COUNT DOCUMENTS.", errorMessage(error));
      return 0;
    }
  },
  update: async function (
    id: number | null = null,
    data: Prisma.workspace_documentsUncheckedUpdateInput = {}
  ) {
    if (!id) throw new Error("No workspace document id provided for update");

    const validKeys = Object.keys(data).filter((key) =>
      this.writable.includes(key)
    );
    if (validKeys.length === 0)
      return { document: { id }, message: "No valid fields to update!" };

    try {
      const document = await prisma.workspace_documents.update({
        where: { id },
        data,
      });
      return { document, message: null };
    } catch (error) {
      console.error(errorMessage(error));
      return { document: null, message: errorMessage(error) };
    }
  },
  _updateAll: async function (
    clause: Prisma.workspace_documentsWhereInput = {},
    data: Prisma.workspace_documentsUncheckedUpdateManyInput = {}
  ) {
    try {
      await prisma.workspace_documents.updateMany({
        where: clause,
        data,
      });
      return true;
    } catch (error) {
      console.error(errorMessage(error));
      return false;
    }
  },
  content: async function (docId: string) {
    if (!docId) throw new Error("No workspace docId provided!");
    const document = await this.get({ docId: String(docId) });
    if (!document) throw new Error(`Could not find a document by id ${docId}`);

    const { fileData } = await import("../utils/files/index.ts");
    const data = await fileData(document.docpath);
    return { title: data.title, content: data.pageContent };
  },
  contentByDocPath: async function (docPath: string) {
    const { fileData } = await import("../utils/files/index.ts");
    const data = await fileData(docPath);
    return { title: data.title, content: data.pageContent };
  },

  // Some data sources have encoded params in them we don't want to log - so strip those details.
  _stripSource: function (sourceString: string, type: string) {
    // Archived Confluence sources can also contain credentials in the query string.
    if (["confluence", "github"].includes(type)) {
      const _src = new URL(sourceString);
      _src.search = ""; // remove all search params that are encoded for resync.
      return _src.toString();
    }

    return sourceString;
  },

  /**
   * Functions for the backend API endpoints - not to be used by the frontend or elsewhere.
   * @namespace api
   */
  api: {
    /**
     * Process a document upload from the API and upsert it into the database. This
     * functionality should only be used by the backend /v1/documents/upload endpoints for post-upload embedding.
     * @param {string} wsSlugs - The slugs of the workspaces to embed the document into, will be comma-separated list of workspace slugs
     * @param {string} docLocation - The location/path of the document that was uploaded
     * @returns {Promise<boolean>} - True if the document was uploaded successfully, false otherwise
     */
    uploadToWorkspace: async function (
      wsSlugs = "",
      docLocation: string | null = null
    ) {
      if (!docLocation)
        return console.log(
          "No document location provided for embedding",
          docLocation
        );

      const slugs = wsSlugs
        .split(",")
        .map((slug) => String(slug)?.trim()?.toLowerCase());
      if (slugs.length === 0)
        return console.log(`No workspaces provided got: ${wsSlugs}`);

      const { Workspace } = await import("./workspace.ts");
      const workspaces = await Workspace.where({ slug: { in: slugs } });
      if (workspaces.length === 0)
        return console.log("No valid workspaces found for slugs: ", slugs);

      // Upsert the document into each workspace - do this sequentially
      // because the document may be large and we don't want to overwhelm the embedder, plus on the first
      // upsert we will then have the cache of the document - making n+1 embeds faster. If we parallelize this
      // we will have to do a lot of extra work to ensure that the document is not embedded more than once.
      for (const workspace of workspaces) {
        const { failedToEmbed = [], errors = [] } = await Document.addDocuments(
          workspace,
          [docLocation]
        );
        if (failedToEmbed.length > 0)
          return console.log(
            `Failed to embed document into workspace ${workspace.slug}`,
            errors
          );
        console.log(`Document embedded into workspace ${workspace.slug}...`);
      }

      return true;
    },
  },
};

export { Document };
