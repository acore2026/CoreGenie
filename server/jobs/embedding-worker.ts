import { errorMessage } from "../utils/errors/message.ts";
import { z } from "zod";
/**
 * Embedding Worker
 *
 * Runs the full document-embedding loop in an isolated child process so that
 * OOM from the native embedding model only kills this worker, not the main server.
 *
 * Spawned on-demand by EmbeddingWorkerManager via BackgroundService/Bree.
 * Processes files sequentially and accepts additional files mid-run.
 *
 * IPC protocol (receives from parent):
 *   { type: "embed", files, workspaceSlug, workspaceId, userId }
 *   { type: "add_files", files }
 *
 * IPC protocol (sends to parent):
 *   { type: "batch_starting", workspaceSlug, filenames, totalDocs }
 *   { type: "doc_starting", workspaceSlug, filename, docIndex, totalDocs }
 *   { type: "chunk_progress", workspaceSlug, filename, chunksProcessed, totalChunks }
 *   { type: "doc_complete", workspaceSlug, filename, docIndex, totalDocs }
 *   { type: "doc_failed", workspaceSlug, filename, error }
 *   { type: "all_complete", workspaceSlug, embedded, failed }
 */

import { randomUUID as uuidv4 } from "node:crypto";
import prisma from "../utils/prisma/index.ts";
import { getVectorDbClass } from "../utils/helpers/index.ts";
import { fileData } from "../utils/files/index.ts";

const queue: string[] = [];
const cancelled = new Set<string>();
let processing = false;
let workspaceSlug = "";
let workspaceId: number | null = null;
let userId: number | null = null;

function emit(event: Record<string, unknown>) {
  try {
    process.send?.({ ...event, silent: true });
  } catch {
    // Parent may have disconnected
  }
}

async function processQueue() {
  if (workspaceId === null || processing || queue.length === 0) return;
  processing = true;

  const VectorDb = getVectorDbClass();
  const batch = [...queue];
  queue.length = 0;

  emit({
    type: "batch_starting",
    workspaceSlug,
    userId,
    filenames: batch,
    totalDocs: batch.length,
  });

  const embedded = [];
  const failedToEmbed = [];

  for (const [index, filePath] of batch.entries()) {
    if (cancelled.has(filePath)) {
      cancelled.delete(filePath);
      continue;
    }

    const docProgress = {
      workspaceSlug,
      userId,
      filename: filePath,
      docIndex: index,
      totalDocs: batch.length,
    };

    const data = await fileData(filePath);
    if (!data) {
      emit({
        type: "doc_failed",
        ...docProgress,
        error: "Failed to load file data",
      });
      failedToEmbed.push(filePath);
      continue;
    }

    const docId = uuidv4();
    const { pageContent: _pageContent, ...metadata } = data;
    const newDoc = {
      docId,
      filename: filePath.split(/[/\\]/).pop() || filePath,
      docpath: filePath,
      workspaceId,
      metadata: JSON.stringify(metadata),
    };

    emit({
      type: "doc_starting",
      ...docProgress,
    });

    // Set context so NativeEmbedder can send chunk_progress IPC messages
    // enriched with workspace/file info (read via process.send in embedChunks).
    global.__embeddingProgress = { workspaceSlug, filename: filePath, userId };

    const { vectorized, error } = await VectorDb.addDocumentToNamespace(
      workspaceSlug,
      { ...data, docId },
      filePath
    );

    if (!vectorized) {
      console.error("Failed to vectorize", metadata?.title || newDoc.filename);
      failedToEmbed.push(metadata?.title || newDoc.filename);
      emit({
        type: "doc_failed",
        ...docProgress,
        error: error || "Unknown error",
      });
      continue;
    }

    try {
      await prisma.workspace_documents.create({ data: newDoc });
      embedded.push(filePath);
      emit({
        type: "doc_complete",
        ...docProgress,
      });
    } catch (err) {
      failedToEmbed.push(filePath);
      console.error(errorMessage(err));
      emit({
        type: "doc_failed",
        ...docProgress,
        error: errorMessage(err),
      });
    }
  }

  processing = false;

  // If new files were added while we were processing, recurse.
  if (queue.length > 0) {
    await processQueue();
    return;
  }

  emit({
    type: "all_complete",
    workspaceSlug,
    userId,
    totalDocs: batch.length,
    embedded: embedded.length,
    failed: failedToEmbed.length,
    embeddedFiles: embedded,
    failedFiles: failedToEmbed,
  });
  process.exit(0);
}

const messageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("embed"),
    workspaceSlug: z.string(),
    workspaceId: z.number().int().positive(),
    files: z.array(z.string()),
    userId: z.number().nullable().optional(),
  }),
  z.object({ type: z.literal("add_files"), files: z.array(z.string()) }),
  z.object({ type: z.literal("remove_file"), filename: z.string() }),
]);
process.on("message", (input) => {
  const parsed = messageSchema.safeParse(input);
  if (!parsed.success) return;
  const msg = parsed.data;

  if (msg.type === "embed") {
    workspaceSlug = msg.workspaceSlug;
    workspaceId = msg.workspaceId;
    userId = msg.userId ?? null;
    queue.push(...msg.files);
    processQueue().catch((err) => {
      console.error("[embedding-worker] Fatal error:", err);
      process.exit(1);
    });
  }

  if (msg.type === "add_files") {
    queue.push(...msg.files);
    // If we're not currently processing (worker is idle between batches),
    // kick off processing immediately.
    if (!processing) {
      processQueue().catch((err) => {
        console.error("[embedding-worker] Fatal error:", err);
        process.exit(1);
      });
    }
  }

  if (msg.type === "remove_file") {
    const idx = queue.indexOf(msg.filename);
    if (idx !== -1) queue.splice(idx, 1);
    else cancelled.add(msg.filename);
    emit({
      type: "file_removed",
      workspaceSlug,
      filename: msg.filename,
    });
  }
});
