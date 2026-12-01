import fs from "node:fs";
import path from "node:path";
import { documentsPath } from "../files/index.ts";
interface PinnedDocument {
  pageContent: string;
  token_count_estimate: number;
  title?: string;
  published?: string;
  [key: string]: unknown;
}
function isPinnedDocument(data: unknown): data is PinnedDocument {
  return (
    !!data &&
    typeof data === "object" &&
    "pageContent" in data &&
    typeof data.pageContent === "string" &&
    "token_count_estimate" in data &&
    typeof data.token_count_estimate === "number"
  );
}
export class DocumentManager {
  workspace: { id: number } | null;
  maxTokens: number;
  documentStoragePath: string;
  constructor({
    workspace = null,
    maxTokens = null,
  }: {
    workspace?: { id: number } | null;
    maxTokens?: number | null;
  }) {
    this.workspace = workspace;
    this.maxTokens = maxTokens || Number.POSITIVE_INFINITY;
    this.documentStoragePath = documentsPath;
  }

  log(text: string, ...args: unknown[]) {
    console.log(`\x1b[36m[DocumentManager]\x1b[0m ${text}`, ...args);
  }

  async pinnedDocuments() {
    if (!this.workspace) return [];
    const { Document } = await import("../../models/documents.ts");
    return await Document.where({
      workspaceId: Number(this.workspace.id),
      pinned: true,
    });
  }

  async pinnedDocs() {
    if (!this.workspace) return [];
    const docPaths = (await this.pinnedDocuments()).map((doc) => doc.docpath);
    if (docPaths.length === 0) return [];

    let tokens = 0;
    const pinnedDocs = [];
    for (const docPath of docPaths) {
      try {
        const filePath = path.resolve(this.documentStoragePath, docPath);
        const data: unknown = JSON.parse(
          fs.readFileSync(filePath, { encoding: "utf-8" })
        );

        if (!isPinnedDocument(data)) {
          this.log(
            `Skipping document - Could not find page content or token_count_estimate in pinned source.`
          );
          continue;
        }

        if (tokens >= this.maxTokens) {
          this.log(
            `Skipping document - Token limit of ${this.maxTokens} has already been exceeded by pinned documents.`
          );
          continue;
        }

        pinnedDocs.push(data);
        tokens += data.token_count_estimate || 0;
      } catch {}
    }

    this.log(
      `Found ${pinnedDocs.length} pinned sources - prepending to content with ~${tokens} tokens of content.`
    );
    return pinnedDocs;
  }
}
