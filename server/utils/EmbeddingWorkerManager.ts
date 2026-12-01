import type { ChildProcess } from "node:child_process";
import type { Response } from "express";
import path from "node:path";
import { EventLogs } from "../models/eventLogs.ts";
interface ProgressEvent {
  type: string;
  workspaceSlug?: string;
  filename?: string;
  filenames?: string[];
  totalDocs?: number;
  userId?: number | null;
  [key: string]: unknown;
}
const runningWorkers = new Map<
  string,
  { worker: ChildProcess; jobId: string }
>();
const sseConnections = new Map<string, Set<Response>>();
const eventHistory = new Map<string, ProgressEvent[]>();
/**
 * Write an SSE event payload to all connected clients for a workspace.
 * Also called by Document.addDocuments for the non-native embedder path.
 */
function emitProgress(slug: string, event: ProgressEvent | string) {
  if (typeof event === "object" && event !== null) {
    const history = eventHistory.get(slug) ?? [];
    history.push(event);
    eventHistory.set(slug, history);

    if (event.type === "all_complete")
      setTimeout(() => {
        if (eventHistory.get(slug) === history) eventHistory.delete(slug);
      }, 10_000);
  }

  const connections = sseConnections.get(slug);
  if (!connections || connections.size === 0) return;
  const data = `data: ${typeof event === "string" ? event : JSON.stringify(event)}\n\n`;
  for (const res of connections) {
    try {
      res.write(data);
    } catch {
      connections.delete(res);
    }
  }
}

function logEmbeddingEvent(msg: ProgressEvent) {
  EventLogs.logEvent(
    "workspace_documents_added",
    {
      workspaceName: msg.workspaceSlug,
      embeddedFiles: msg.embeddedFiles ?? [],
      failedFiles: msg.failedFiles ?? [],
      embedded: msg.embedded ?? 0,
      failed: msg.failed ?? 0,
    },
    msg.userId ?? null
  ).catch(() => {});
}

function addSSEConnection(slug: string, res: Response) {
  const connections = sseConnections.get(slug) ?? new Set<Response>();
  connections.add(res);
  sseConnections.set(slug, connections);

  // Only replay buffered events when a worker is actively running.
  // If the worker has already exited the history is stale (e.g. contains
  // all_complete from a previous run) and replaying it would poison a
  // new SSE connection opened for a subsequent embedding job.
  if (!runningWorkers.has(slug)) return;

  const history = eventHistory.get(slug);
  if (history) {
    for (const event of history) {
      try {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      } catch {
        break;
      }
    }
  }
}

function removeSSEConnection(slug: string, res: Response) {
  const set = sseConnections.get(slug);
  if (!set) return;
  set.delete(res);
  if (set.size === 0) sseConnections.delete(slug);
}

/**
 * Dispatch files to an embedding worker for the native embedder.
 * If a worker is already running for this workspace, appends files to it.
 * Otherwise spawns a new worker via BackgroundService.
 *
 * @param {string} slug - Workspace slug
 * @param {string[]} files - Document paths to embed
 * @param {number} workspaceId - Workspace DB id
 * @param {number|null} userId
 */
async function embedFiles(
  slug: string,
  files: string[],
  workspaceId: number,
  userId: number | null
) {
  const existing = runningWorkers.get(slug);
  if (existing) {
    const { worker } = existing;
    try {
      worker.send({ type: "add_files", files });
      return;
    } catch {
      runningWorkers.delete(slug);
    }
  }

  // Clear stale event history from any previous run so new SSE
  // connections don't replay old events (including all_complete).
  eventHistory.delete(slug);

  const { BackgroundService } = await import("./BackgroundWorkers/index.ts");
  const bg = new BackgroundService();
  const scriptPath = path.resolve(
    bg.jobsRoot,
    `embedding-worker.${bg.jobExtension}`
  );
  const { worker, jobId } = await bg.spawnWorker(scriptPath);

  runningWorkers.set(slug, { worker, jobId });
  let workerCompleted = false;
  worker.on("message", (msg: ProgressEvent) => {
    if (!msg || !msg.type) return;
    if (msg.type === "all_complete") {
      workerCompleted = true;
      logEmbeddingEvent(msg);
    }
    emitProgress(slug, msg);
  });

  worker.on("exit", (code) => {
    if (runningWorkers.get(slug)?.worker === worker) {
      runningWorkers.delete(slug);
    }
    bg.removeJob(jobId).catch(() => {});

    if (!workerCompleted) {
      emitProgress(slug, {
        type: "all_complete",
        workspaceSlug: slug,
        error: `Worker exited unexpectedly (code ${code ?? "unknown"})`,
        embedded: 0,
        failed: 0,
      });
    }
  });

  worker.on("error", (err) => {
    console.error(
      `[EmbeddingWorkerManager] Worker error for ${slug}:`,
      err.message
    );
    if (runningWorkers.get(slug)?.worker === worker) {
      runningWorkers.delete(slug);
    }
  });

  worker.send({
    type: "embed",
    files,
    workspaceSlug: slug,
    workspaceId,
    userId,
  });
}

/**
 * Remove a queued (not yet processing) file from the embedding worker.
 * @param {string} slug - Workspace slug
 * @param {string} filename - Document path to dequeue
 * @returns {boolean} true if the message was sent to the worker
 */
function removeQueuedFile(slug: string, filename: string) {
  const entry = runningWorkers.get(slug);
  if (!entry) return false;
  try {
    entry.worker.send({ type: "remove_file", filename });
  } catch {
    return false;
  }

  // Scrub the file from the event history so replayed SSE state is consistent.
  const history = eventHistory.get(slug);
  if (history) {
    const cleaned = history.filter(
      (e) => !(e.filename === filename && e.type !== "file_removed")
    );
    for (const e of cleaned) {
      if (e.type === "batch_starting" && e.filenames) {
        e.filenames = e.filenames.filter((f) => f !== filename);
        e.totalDocs = e.filenames.length;
      }
    }
    eventHistory.set(slug, cleaned);
  }
  return true;
}

function isNativeEmbedder() {
  const engine = process.env.EMBEDDING_ENGINE;
  return !engine || engine === "native";
}

export {
  emitProgress,
  addSSEConnection,
  removeSSEConnection,
  embedFiles,
  removeQueuedFile,
  isNativeEmbedder,
};
