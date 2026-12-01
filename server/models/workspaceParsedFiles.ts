import type { Prisma } from "@prisma/client";
import prisma from "../utils/prisma/index.js";
import { errorMessage } from "../utils/errors/message.ts";
import { EventLogs } from "./eventLogs.ts";
import { Document } from "./documents.ts";
import { documentsPath, directUploadsPath } from "../utils/files/index.js";
import { safeJsonParse } from "../utils/http/index.js";
import fs from "node:fs";
import path from "node:path";
import type { workspaces } from "@prisma/client";

type Id = number | string;
type Entity = { id: number };
function parseMetadata(encoded: string | null): Record<string, unknown> {
  const data = safeJsonParse(encoded, {});
  return data && typeof data === "object" && !Array.isArray(data)
    ? { ...data }
    : {};
}

const WorkspaceParsedFiles = {
  create: async function ({
    filename,
    workspaceId,
    userId = null,
    threadId = null,
    metadata = null,
    tokenCountEstimate = 0,
  }: {
    filename: string;
    workspaceId: Id;
    userId?: Id | null;
    threadId?: Id | null;
    metadata?: string | null;
    tokenCountEstimate?: number;
  }) {
    try {
      const file = await prisma.workspace_parsed_files.create({
        data: {
          filename,
          workspaceId: parseInt(String(workspaceId)),
          userId: userId ? parseInt(String(userId)) : null,
          threadId: threadId ? parseInt(String(threadId)) : null,
          metadata,
          tokenCountEstimate,
        },
      });

      await EventLogs.logEvent(
        "workspace_file_uploaded",
        {
          filename,
          workspaceId,
        },
        userId
      );

      return { file, error: null };
    } catch (error) {
      console.error(
        "FAILED TO CREATE PARSED FILE RECORD.",
        errorMessage(error)
      );
      return { file: null, error: errorMessage(error) };
    }
  },

  /**
   * Gets a parsed file by its ID or a clause.
   * @param {object} clause - The clause to filter the parsed files.
   * @returns {Promise<import("@prisma/client").workspace_parsed_files | null>} The parsed file.
   */
  get: async function (clause: Prisma.workspace_parsed_filesWhereInput = {}) {
    try {
      const file = await prisma.workspace_parsed_files.findFirst({
        where: clause,
      });
      return file;
    } catch (error) {
      console.error(errorMessage(error));
      return null;
    }
  },

  where: async function (
    clause: Prisma.workspace_parsed_filesWhereInput = {},
    limit: number | null = null,
    orderBy: Prisma.workspace_parsed_filesFindManyArgs["orderBy"] | null = null,
    select: Prisma.workspace_parsed_filesSelect | null = null
  ) {
    try {
      const files = await prisma.workspace_parsed_files.findMany({
        where: clause,
        ...(limit !== null ? { take: limit } : {}),
        ...(orderBy !== null ? { orderBy } : {}),
        ...(select !== null ? { select } : {}),
      });
      return files;
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },

  delete: async function (
    clause: Prisma.workspace_parsed_filesWhereInput = {}
  ) {
    try {
      const result = await prisma.workspace_parsed_files.deleteMany({
        where: clause,
      });
      return result.count > 0;
    } catch (error) {
      console.error(errorMessage(error));
      return false;
    }
  },

  totalTokenCount: async function (
    clause: Prisma.workspace_parsed_filesWhereInput = {}
  ) {
    const { _sum } = await prisma.workspace_parsed_files.aggregate({
      where: clause,
      _sum: { tokenCountEstimate: true },
    });
    return _sum.tokenCountEstimate || 0;
  },

  /**
   * Moves a parsed file to the documents and embeds it.
   * @param {import("@prisma/client").users | null} user - The user performing the operation.
   * @param {number} fileId - The ID of the parsed file.
   * @param {import("@prisma/client").workspaces} workspace - The workspace the file belongs to.
   * @returns {Promise<{ success: boolean, error: string | null, document: import("@prisma/client").workspace_documents | null }>} The result of the operation.
   */
  moveToDocumentsAndEmbed: async function (
    user: Entity | null,
    fileId: Id,
    workspace: workspaces
  ) {
    try {
      const parsedFile = await this.get({
        id: parseInt(String(fileId)),
        ...(user ? { userId: user.id } : {}),
        workspaceId: workspace.id,
      });
      if (!parsedFile) throw new Error("File not found");

      // Get file location from metadata
      const metadata = parseMetadata(parsedFile.metadata);
      const location = metadata.location;
      if (typeof location !== "string" || !location)
        throw new Error("No file location in metadata");

      // Get file from metadata location
      const sourceFile = path.join(directUploadsPath, path.basename(location));
      if (!fs.existsSync(sourceFile)) throw new Error("Source file not found");

      // Move to custom-documents
      const customDocsPath = path.join(documentsPath, "custom-documents");
      if (!fs.existsSync(customDocsPath))
        fs.mkdirSync(customDocsPath, { recursive: true });

      // Copy the file to custom-documents
      const targetPath = path.join(customDocsPath, path.basename(location));
      fs.copyFileSync(sourceFile, targetPath);
      fs.unlinkSync(sourceFile);

      const {
        failedToEmbed = [],
        errors = [],
        embedded = [],
      } = await Document.addDocuments(
        workspace,
        [`custom-documents/${path.basename(location)}`],
        parsedFile.userId
      );

      if (failedToEmbed.length > 0)
        throw new Error(String(errors[0] || "Failed to embed document"));

      const document = await Document.get({
        workspaceId: workspace.id,
        docpath: embedded[0],
      });
      return { success: true, error: null, document };
    } catch (error) {
      console.error("Failed to move and embed file:", error);
      return { success: false, error: errorMessage(error), document: null };
    } finally {
      await this.delete({
        id: parseInt(String(fileId)),
        ...(user ? { userId: user.id } : {}),
        workspaceId: workspace.id,
      });
    }
  },

  getContextMetadataAndLimits: async function (
    workspace: Entity & { contextWindow?: number | null },
    thread: Entity | null = null,
    user: Entity | null = null
  ) {
    try {
      if (!workspace) throw new Error("Workspace is required");
      const files = await this.where({
        workspaceId: workspace.id,
        threadId: thread?.id || null,
        ...(user ? { userId: user.id } : {}),
      });

      const results = [];
      let totalTokens = 0;

      for (const file of files) {
        const metadata = parseMetadata(file.metadata);
        totalTokens += file.tokenCountEstimate || 0;
        results.push({
          id: file.id,
          title: metadata.title || metadata.location,
          location: metadata.location,
          token_count_estimate: file.tokenCountEstimate,
        });
      }

      return {
        files: results,
        contextWindow: workspace.contextWindow,
        currentContextTokenCount: totalTokens,
      };
    } catch (error) {
      console.error("Failed to get context metadata:", error);
      return {
        files: [],
        contextWindow: Infinity,
        currentContextTokenCount: 0,
      };
    }
  },

  getContextFiles: async function (
    workspace: Entity,
    thread: Entity | null = null,
    user: Entity | null = null
  ) {
    try {
      const files = await this.where({
        workspaceId: workspace.id,
        threadId: thread?.id || null,
        ...(user ? { userId: user.id } : {}),
      });

      const results = [];
      for (const file of files) {
        const metadata = parseMetadata(file.metadata);
        const location = metadata.location;
        if (typeof location !== "string" || !location) continue;

        const sourceFile = path.join(
          directUploadsPath,
          path.basename(location)
        );
        if (!fs.existsSync(sourceFile)) continue;

        const content = fs.readFileSync(sourceFile, "utf-8");
        const data = safeJsonParse(content, null);
        if (
          !data ||
          typeof data !== "object" ||
          !("pageContent" in data) ||
          !data.pageContent
        )
          continue;

        results.push({
          pageContent: data.pageContent,
          token_count_estimate: file.tokenCountEstimate,
          ...metadata,
        });
      }

      return results;
    } catch (error) {
      console.error("Failed to get context files:", error);
      return [];
    }
  },
};

export { WorkspaceParsedFiles };
