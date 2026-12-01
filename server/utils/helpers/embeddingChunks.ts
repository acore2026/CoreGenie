import { emitProgress } from "../EmbeddingWorkerManager.ts";
export function maximumChunkLength() {
  if (
    !!process.env.EMBEDDING_MODEL_MAX_CHUNK_LENGTH &&
    !Number.isNaN(Number(process.env.EMBEDDING_MODEL_MAX_CHUNK_LENGTH)) &&
    Number(process.env.EMBEDDING_MODEL_MAX_CHUNK_LENGTH) > 1
  )
    return Number(process.env.EMBEDDING_MODEL_MAX_CHUNK_LENGTH);

  return 1_000;
}

export function toChunks<T>(arr: T[], size: number) {
  return Array.from({ length: Math.ceil(arr.length / size) }, (_v, i) =>
    arr.slice(i * size, i * size + size)
  );
}

/**
 * Report chunk-level embedding progress from any embedder.
 * Works in both the child worker process (IPC via process.send) and the
 * main server process (direct SSE emit via EmbeddingWorkerManager).
 *
 * Requires `global.__embeddingProgress` to be set by the caller with
 * { workspaceSlug, filename, userId }.
 *
 * @param {number} chunksProcessed
 * @param {number} totalChunks
 */
export function reportEmbeddingProgress(
  chunksProcessed: number,
  totalChunks: number
) {
  if (!global.__embeddingProgress) return;
  const ctx = global.__embeddingProgress;
  const event = {
    type: "chunk_progress",
    workspaceSlug: ctx.workspaceSlug,
    filename: ctx.filename,
    userId: ctx.userId,
    chunksProcessed,
    totalChunks,
    silent: true,
  };

  if (typeof process.send === "function") {
    try {
      process.send(event);
    } catch {}
    return;
  }

  emitProgress(ctx.workspaceSlug, event);
}
