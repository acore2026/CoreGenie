import type { Prisma } from "@prisma/client";
import prisma from "../utils/prisma/index.js";
import { errorMessage } from "../utils/errors/message.ts";

import { runConversations } from "./scheduledJob/conversations.ts";

const ScheduledJobRun = {
  statuses: {
    queued: "queued",
    running: "running",
    completed: "completed",
    failed: "failed",
    timed_out: "timed_out",
  },

  // Non-terminal statuses — a row in any of these states is considered
  // "in flight" for dedup purposes. The parent claims a row as `queued`
  // when enqueuing; the worker transitions it to `running` once it
  // actually begins executing (it may sit in p-queue first).
  nonTerminalStatuses: ["queued", "running"],

  /**
   * Claim a new run for a job. At most one in-flight run per job is allowed —
   * if a `queued` or `running` row already exists, this returns null and the
   * caller should drop the request. The check + insert run inside an
   * interactive transaction so two concurrent callers cannot both pass;
   * SQLite serializes writes.
   *
   * The row is created in `queued` status; the worker transitions it to
   * `running` via markRunning() once it actually begins executing.
   *
   * @param {number} jobId
   * @returns {Promise<object|null>} The created run row, or null if a run is
   *   already in progress for this job (or on failure).
   */
  start: async function (jobId: number) {
    try {
      return await prisma.$transaction(async (tx) => {
        const existing = await tx.scheduled_job_runs.findFirst({
          where: {
            jobId: Number(jobId),
            status: { in: this.nonTerminalStatuses },
          },
          select: { id: true },
        });
        if (existing) return null;

        return tx.scheduled_job_runs.create({
          data: {
            jobId: Number(jobId),
            status: this.statuses.queued,
          },
        });
      });
    } catch (error) {
      console.error(
        "Failed to enqueue scheduled job run:",
        errorMessage(error)
      );
      return null;
    }
  },

  /**
   * Transition a queued run into the running state. Called by the worker as
   * its first DB write, so `startedAt` reflects actual execution start rather
   * than queue-claim time. Filtered updateMany makes it a no-op if the row
   * has already been transitioned to a terminal state (e.g. parent failed it
   * because the worker failed to spawn, then a stale child somehow boots).
   *
   * @param {number} id - scheduled_job_runs.id
   * @returns {Promise<boolean>} true if the row transitioned, false otherwise
   */
  markRunning: async function (id: number) {
    try {
      const result = await prisma.scheduled_job_runs.updateMany({
        where: { id: Number(id), status: this.statuses.queued },
        data: {
          status: this.statuses.running,
          startedAt: new Date(),
        },
      });
      return result.count > 0;
    } catch (error) {
      console.error(
        "Failed to transition scheduled job run to running:",
        errorMessage(error)
      );
      return false;
    }
  },

  /**
   * Mark a run as failed only if it has not already reached a terminal state.
   * Used by the parent process when a worker exits unexpectedly — atomic
   * filtered update prevents clobbering a row the worker already transitioned
   * to `completed` (the rare race where the worker succeeded but exited
   * non-zero during cleanup).
   * @param {number} id - scheduled_job_runs.id
   * @param {string} errorMsg
   */
  failIfNotTerminal: async function (id: number, errorMsg: string) {
    try {
      const result = await prisma.scheduled_job_runs.updateMany({
        where: {
          id: Number(id),
          status: { in: this.nonTerminalStatuses },
        },
        data: {
          status: this.statuses.failed,
          error: String(errorMsg || "Worker exited unexpectedly"),
          completedAt: new Date(),
        },
      });
      return result.count > 0;
    } catch (error) {
      console.error(
        "Failed to conditionally fail scheduled job run:",
        errorMessage(error)
      );
      return false;
    }
  },

  complete: async function (id: number, { result }: { result?: unknown } = {}) {
    try {
      const run = await prisma.scheduled_job_runs.update({
        where: { id: Number(id) },
        data: {
          status: this.statuses.completed,
          result: typeof result === "string" ? result : JSON.stringify(result),
          completedAt: new Date(),
        },
      });
      return run;
    } catch (error) {
      console.error(
        "Failed to complete scheduled job run:",
        errorMessage(error)
      );
      return null;
    }
  },

  fail: async function (
    id: number,
    { error: errorMsg }: { error?: unknown } = {}
  ) {
    try {
      // Use updateMany with a filter to avoid overwriting a run that was
      // already moved to a terminal state (e.g., killed by user).
      const result = await prisma.scheduled_job_runs.updateMany({
        where: {
          id: Number(id),
          status: { in: this.nonTerminalStatuses },
        },
        data: {
          status: this.statuses.failed,
          error: String(errorMsg || "Unknown error"),
          completedAt: new Date(),
        },
      });
      if (result.count === 0) return null;
      return await this.get({ id: Number(id) });
    } catch (error) {
      console.error(
        "Failed to mark scheduled job run as failed:",
        errorMessage(error)
      );
      return null;
    }
  },

  timeout: async function (id: number) {
    try {
      // Use updateMany with a filter to avoid overwriting a run that was
      // already moved to a terminal state (e.g., killed by user).
      const result = await prisma.scheduled_job_runs.updateMany({
        where: {
          id: Number(id),
          status: { in: this.nonTerminalStatuses },
        },
        data: {
          status: this.statuses.timed_out,
          error: "Job execution timed out",
          completedAt: new Date(),
        },
      });
      if (result.count === 0) return null;
      return await this.get({ id: Number(id) });
    } catch (error) {
      console.error(
        "Failed to mark scheduled job run as timed out:",
        errorMessage(error)
      );
      return null;
    }
  },

  /**
   * Kill a running or queued job run. This marks the run as failed with a
   * user-initiated kill message. The actual worker process termination is
   * handled by BackgroundService.killRun().
   * - Killing a run will also mark it as read (user killed it, so dont bother with unread status)
   * @param {number} id - scheduled_job_runs.id
   * @returns {Promise<object|null>} The updated run row, or null if not killable
   */
  kill: async function (id: number) {
    try {
      const result = await prisma.scheduled_job_runs.updateMany({
        where: {
          id: Number(id),
          status: { in: this.nonTerminalStatuses },
        },
        data: {
          status: this.statuses.failed,
          error: "Job killed by user",
          completedAt: new Date(),
          readAt: new Date(),
        },
      });
      if (result.count === 0) return null;
      return await this.get({ id: Number(id) });
    } catch (error) {
      console.error("Failed to kill scheduled job run:", errorMessage(error));
      return null;
    }
  },

  get: async function <I extends Prisma.scheduled_job_runsInclude = {}>(
    clause: Prisma.scheduled_job_runsWhereInput = {},
    include: I = {} as I
  ) {
    try {
      const run = await prisma.scheduled_job_runs.findFirst({
        where: clause,
        include,
      });
      return run || null;
    } catch (error) {
      console.error("Failed to get scheduled job run:", errorMessage(error));
      return null;
    }
  },

  where: async function (
    clause: Prisma.scheduled_job_runsWhereInput = {},
    limit: number | null = null,
    orderBy: Prisma.scheduled_job_runsFindManyArgs["orderBy"] | null = null,
    include: Prisma.scheduled_job_runsInclude = {},
    offset = 0
  ) {
    try {
      const results = await prisma.scheduled_job_runs.findMany({
        where: clause,
        ...(limit !== null ? { take: limit } : {}),
        ...(orderBy !== null
          ? { orderBy }
          : { orderBy: { startedAt: "desc" } }),
        ...(Object.keys(include).length > 0 ? { include } : {}),
        ...(offset !== null ? { skip: offset } : {}),
      });
      return results;
    } catch (error) {
      console.error("Failed to query scheduled job runs:", errorMessage(error));
      return [];
    }
  },

  markRead: async function (id: number) {
    try {
      await prisma.scheduled_job_runs.update({
        where: { id: Number(id) },
        data: { readAt: new Date() },
      });
      return true;
    } catch (error) {
      console.error("Failed to mark run as read:", errorMessage(error));
      return false;
    }
  },

  delete: async function (clause: Prisma.scheduled_job_runsWhereInput = {}) {
    try {
      await prisma.scheduled_job_runs.deleteMany({ where: clause });
      return true;
    } catch (error) {
      console.error(
        "Failed to delete scheduled job runs:",
        errorMessage(error)
      );
      return false;
    }
  },

  /**
   * Mark all orphaned in-flight runs (queued or running) as failed — used on
   * cold startup to recover rows whose owning worker died with the server.
   */
  failOrphanedRuns: async function () {
    try {
      const result = await prisma.scheduled_job_runs.updateMany({
        where: { status: { in: this.nonTerminalStatuses } },
        data: {
          status: this.statuses.failed,
          error: "Server restarted during execution",
          completedAt: new Date(),
        },
      });
      return result.count;
    } catch (error) {
      console.error("Failed to fail orphaned runs:", errorMessage(error));
      return 0;
    }
  },

  ...runConversations,
};

export { ScheduledJobRun };
