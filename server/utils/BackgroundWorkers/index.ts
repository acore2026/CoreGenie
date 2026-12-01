import path from "node:path";
import { serverCodeRoot, serverRoot } from "../paths.mts";
import { randomUUID } from "node:crypto";
import type { ChildProcess } from "node:child_process";
import type { scheduled_jobs } from "@prisma/client";
import Graceful from "@ladjs/graceful";
import Bree from "@mintplex-labs/bree";
import later from "@breejs/later";
import QueueExport from "p-queue";
import { setLogger } from "../logger/index.ts";
import { safeJsonParse } from "../http/index.ts";

// p-queue v6 exports a CommonJS object. Native ESM and the test runner
// unwrap its default export differently.
const queueModule: typeof QueueExport | { default: typeof QueueExport } =
  QueueExport;
const PQueue =
  typeof queueModule === "function"
    ? queueModule
    : (queueModule as { default: typeof QueueExport }).default;

// Use UTC time for cron interpretation. This ensures consistent behavior
// regardless of server timezone (e.g., when running in containers).
later.date.UTC();

export class BackgroundService {
  logger!: ReturnType<typeof setLogger>;
  bree: Bree | null = null;
  graceful: Graceful | null = null;
  name = "BackgroundWorkerService";
  static _instance: BackgroundService | null = null;
  documentSyncEnabled = false;
  memoryExtractionEnabled = false;
  readonly jobExtension = serverCodeRoot === serverRoot ? "ts" : "js";
  #root = path.join(serverCodeRoot, "jobs");
  #scheduledJobTimers = new Map<number, { clear(): void }>();
  #scheduledJobQueue = new PQueue({
    concurrency: Number(process.env.SCHEDULED_JOB_MAX_CONCURRENT) || 1,
  });
  // Tracks in-flight worker processes per scheduled jobId so we can kill any
  // active runs when the job is deleted. Without this, a running worker
  // outlives the cascade-delete of its scheduled_job_runs row and throws when
  // it tries to write the result back (prisma.update on a missing row).
  #scheduledJobWorkers = new Map<number, Set<ChildProcess>>();

  #alwaysRunJobs: Bree.JobOptions[] = [
    {
      name: "sync-three-gpp-catalog",
      timeout: "10s",
      interval: "5m",
    },
    {
      name: "cleanup-orphan-documents",
      timeout: "1m",
      interval: "12hr",
    },
    {
      name: "cleanup-generated-files",
      timeout: "5m",
      interval: "8hr",
    },
  ];

  #memoryJobs = [
    {
      name: "extract-memories",
      interval: process.env.MEMORY_EXTRACTION_INTERVAL || "3hr",
    },
  ];

  #documentSyncJobs = [
    // Job for auto-sync of documents
    // https://github.com/breejs/bree
    {
      name: "sync-watched-documents",
      interval: "1hr",
    },
  ];

  constructor() {
    if (BackgroundService._instance) {
      this.#log("SINGLETON LOCK: Using existing BackgroundService.");
      return BackgroundService._instance;
    }

    this.logger = setLogger();
    BackgroundService._instance = this;
  }

  #log(text: string, ...args: unknown[]) {
    console.log(`\x1b[36m[${this.name}]\x1b[0m ${text}`, ...args);
  }

  /**
   * Returns the root path where job files are located.
   * Handles the difference between development and production (bundled) environments.
   * @returns {string}
   */
  get jobsRoot() {
    return this.#root;
  }

  /**
   * Wraps the logger so that IPC messages carrying `silent: true` are
   * suppressed. Bree unconditionally calls `logger.info(message)` for
   * every IPC message from forked processes, so this is the only
   * interception point.
   */
  #makeBreeLogger() {
    const base = this.logger;
    return {
      info: (message: unknown, ...args: unknown[]) => {
        if (
          !args.length &&
          message &&
          typeof message === "object" &&
          "silent" in message &&
          message.silent === true
        )
          return;
        base.info(String(message), ...args);
      },
      warn: (message: unknown, ...args: unknown[]) =>
        base.warn(String(message), ...args),
      error: (message: unknown, ...args: unknown[]) =>
        base.error(String(message), ...args),
    };
  }

  async boot() {
    const { DocumentSyncQueue } =
      await import("../../models/documentSyncQueue.ts");
    const { SystemSettings } = await import("../../models/systemSettings.ts");
    const { ScheduledJobRun } = await import("../../models/scheduledJobRun.ts");

    this.documentSyncEnabled = await DocumentSyncQueue.enabled();
    this.memoryExtractionEnabled = await SystemSettings.autoMemoriesEnabled();

    // Mark any orphaned scheduled job runs as failed (server crashed mid-execution)
    const orphanedCount = await ScheduledJobRun.failOrphanedRuns();
    if (orphanedCount > 0) {
      this.#log(
        `Marked ${orphanedCount} orphaned scheduled job run(s) as failed`
      );
    }

    const jobsToRun = this.jobs();

    this.#log("Starting...");
    this.bree = new Bree({
      logger: this.#makeBreeLogger(),
      root: this.#root,
      defaultExtension: this.jobExtension,
      acceptedExtensions: [`.${this.jobExtension}`],
      jobs: jobsToRun,
      errorHandler: this.onError.bind(this),
      workerMessageHandler: this.onWorkerMessageHandler.bind(this),
      runJobsAs: "process",
    });
    this.graceful = new Graceful({ brees: [this.bree], logger: this.logger });
    this.graceful.listen();

    await this.bree.start();
    this.#log(
      `Service started with ${jobsToRun.length} jobs`,
      jobsToRun.map((j) => j.name)
    );

    await this.#bootScheduledJobs();
  }

  /**
   * Cleanup scheduled jobs (in-process cron timers + p-queue)
   */
  #cleanupScheduledJobs() {
    for (const [id, timer] of this.#scheduledJobTimers) {
      timer.clear();
      this.#scheduledJobTimers.delete(id);
    }
    this.#scheduledJobQueue.clear();
  }

  async stop() {
    this.#log("Stopping...");
    this.#cleanupScheduledJobs();
    if (this.bree)
      await this.bree.stop().catch((error) => this.logger.error(String(error)));
    this.bree = null;
    this.graceful = null;
    this.#log("Service stopped");
  }

  /** @returns {import("@mintplex-labs/bree").Job[]} */
  jobs() {
    const activeJobs = [...this.#alwaysRunJobs];
    if (this.memoryExtractionEnabled) activeJobs.push(...this.#memoryJobs);
    if (this.documentSyncEnabled) activeJobs.push(...this.#documentSyncJobs);
    return activeJobs;
  }

  /**
   * Sync the memory extraction job based on current settings.
   * Called when memory_enabled or memory_auto_extraction changes.
   * @param {boolean} enabled - The desired state (should the extraction job run?)
   */
  async syncMemoryJob(enabled: boolean) {
    if (!this.bree) return;

    const jobName = this.#memoryJobs[0].name;
    const isCurrentlyRunning = this.bree.config.jobs.some(
      (j) => j.name === jobName
    );

    if (enabled && !isCurrentlyRunning) {
      this.memoryExtractionEnabled = true;
      await this.bree.add(this.#memoryJobs[0]);
      await this.bree.start(jobName);
      this.#log(`Added and started ${jobName} job`);
    } else if (!enabled && isCurrentlyRunning) {
      this.memoryExtractionEnabled = false;
      await this.bree.stop(jobName);
      await this.bree.remove(jobName);
      this.#log(`Stopped and removed ${jobName} job`);
    }
  }

  onError(error: Error) {
    this.logger.error(`${error.message}`, {
      service: "bg-worker",
      origin: error.name,
    });
  }

  onWorkerMessageHandler(message: {
    name?: string;
    silent?: boolean;
    message?: string | { silent?: boolean };
  }) {
    if (
      message?.silent ||
      (typeof message.message === "object" && message.message?.silent)
    )
      return;
    this.logger.info(`${message.message}`, {
      service: "bg-worker",
      origin: message.name,
    });
  }

  /**
   * Spawn a one-off Bree worker process for the given script.
   * @param {string} scriptPath - Absolute path to the worker JS file
   * @returns {Promise<{ worker: ChildProcess, jobId: string }>}
   */
  async spawnWorker(scriptPath: string) {
    if (!this.bree)
      throw new Error("BackgroundService has not been booted yet");

    const jobId = `${path.basename(scriptPath, path.extname(scriptPath))}-${randomUUID()}`;

    await this.bree.add({
      name: jobId,
      path: scriptPath,
    });

    await this.bree.run(jobId);
    const worker = this.bree.workers.get(jobId);

    if (!worker || !("send" in worker))
      throw new Error("Bree did not start a child process");

    return { worker, jobId };
  }

  /**
   * Remove a one-off Bree job registration so stale entries don't accumulate.
   * @param {string} jobId
   */
  async removeJob(jobId: string) {
    if (!jobId) return;
    try {
      if (this.bree) await this.bree.remove(jobId);
    } catch {
      /* Job may already be removed */
    }
  }

  // ---------------------------------------------------------------
  // Scheduled Jobs — in-process cron timers + p-queue
  //
  // Bree tightly couples scheduling with worker spawning — when a
  // Bree cron fires, it directly calls run() which immediately
  // spawns a child process with no way to intercept it. We manage
  // our own cron timers (via later.setInterval) to decouple
  // scheduling from execution so we can route jobs through p-queue
  // for global concurrency control before spawning workers.
  //
  // Per-job dedup lives in the database, not in process memory: any
  // non-terminal row (`queued` or `running`) in scheduled_job_runs means
  // the job has a run in flight. ScheduledJobRun.start() does the check +
  // insert atomically and creates the row in `queued` status. The worker
  // transitions it to `running` once it actually begins executing, so
  // `startedAt` reflects execution start rather than queue-claim time.
  // Cron-fired and manually-triggered enqueues use the same rule —
  // at most one in-flight run per job, regardless of source.
  // ---------------------------------------------------------------

  /**
   * Register cron timers for all enabled scheduled jobs on startup.
   */
  async #bootScheduledJobs() {
    const { ScheduledJob } = await import("../../models/scheduledJob.ts");
    const enabledJobs = await ScheduledJob.allEnabled();

    for (const job of enabledJobs) {
      await ScheduledJob.recomputeNextRunAt(job.id);
      const current = await ScheduledJob.get({ id: job.id });
      if (current?.enabled) this.addScheduledJob(current);
    }

    if (enabledJobs.length > 0) {
      this.#log(
        `Registered ${enabledJobs.length} scheduled job(s) (max concurrent: ${this.#scheduledJobQueue.concurrency})`,
        enabledJobs.map((j) => `${j.name} (${j.schedule})`)
      );
    }
  }

  /**
   * Register an in-process cron timer for a scheduled job.
   * When the cron fires, the jobId is enqueued for execution.
   * @param {object} job - scheduled_jobs DB record
   */
  addScheduledJob(
    job: Pick<
      scheduled_jobs,
      "id" | "scheduleConfig" | "schedule" | "nextRunAt"
    >
  ) {
    this.removeScheduledJob(job.id, { killWorkers: false });
    const visualConfig = safeJsonParse(job.scheduleConfig, null);
    if (
      visualConfig &&
      typeof visualConfig === "object" &&
      "type" in visualConfig &&
      visualConfig.type
    ) {
      const target = job.nextRunAt ? new Date(job.nextRunAt).getTime() : 0;
      const delay = Math.min(Math.max(target - Date.now(), 0), 2_147_000_000);
      const timeout = setTimeout(async () => {
        const { ScheduledJob } = await import("../../models/scheduledJob.ts");
        const claimed = await ScheduledJob.claimScheduledTrigger(job.id);
        if (claimed) {
          const run = await this.enqueueScheduledJob(job.id);
          if (!run && claimed.scheduleType === "once") {
            const deferred = await ScheduledJob.deferOneTimeTrigger(job.id);
            if (deferred) this.addScheduledJob(deferred);
            else this.#scheduledJobTimers.delete(job.id);
            return;
          }
          if (claimed.enabled) this.addScheduledJob(claimed);
          else this.#scheduledJobTimers.delete(job.id);
          return;
        }
        await this.syncScheduledJob(job.id);
      }, delay);
      this.#scheduledJobTimers.set(job.id, {
        clear: () => clearTimeout(timeout),
      });
      return;
    }
    const sched = later.parse.cron(job.schedule);
    const timer = later.setInterval(() => {
      this.enqueueScheduledJob(job.id);
    }, sched);
    if (timer) this.#scheduledJobTimers.set(job.id, timer);
  }

  /**
   * Remove an in-process cron timer for a scheduled job and kill any in-flight
   * worker processes for it. Killing in-flight workers prevents them from
   * writing results back to a scheduled_job_runs row that the FK cascade (from
   * a subsequent ScheduledJob.delete) is about to remove.
   * @param {number} jobId - scheduled_jobs.id
   */
  removeScheduledJob(jobId: number, { killWorkers = true } = {}) {
    const timer = this.#scheduledJobTimers.get(jobId);
    if (timer) timer.clear();
    this.#scheduledJobTimers.delete(jobId);

    if (!killWorkers) return;
    const workers = this.#scheduledJobWorkers.get(jobId);
    if (workers) {
      for (const worker of workers) {
        try {
          worker.kill("SIGTERM");
        } catch {
          /* worker may have already exited */
        }
      }
      this.#scheduledJobWorkers.delete(jobId);
    }
  }

  /**
   * Re-sync a scheduled job's cron timer after an update.
   * Removes the old timer and re-adds if still enabled.
   * @param {number} jobId - scheduled_jobs.id
   */
  async syncScheduledJob(jobId: number) {
    const { ScheduledJob } = await import("../../models/scheduledJob.ts");
    this.removeScheduledJob(jobId, { killWorkers: false });
    const job = await ScheduledJob.get({ id: Number(jobId) });
    if (job && job.enabled) {
      this.addScheduledJob(job);
    }
  }

  /**
   * Kill a specific run's worker process. This terminates the worker but does
   * not update the database — the caller should use ScheduledJobRun.kill()
   * before or after calling this to mark the run as failed.
   *
   * @param {number} jobId - scheduled_jobs.id (parent job)
   * @param {number} runId - scheduled_job_runs.id (not directly used, but for
   *   future multi-run support; currently we kill all workers for the jobId)
   * @returns {boolean} true if a worker was found and killed, false otherwise
   */
  killRun(jobId: number, _runId?: number) {
    const workers = this.#scheduledJobWorkers.get(Number(jobId));
    if (!workers || workers.size === 0) return false;

    let killed = false;
    for (const worker of workers) {
      try {
        worker.kill("SIGTERM");
        killed = true;
      } catch {
        /* worker may have already exited */
      }
    }
    return killed;
  }

  /**
   * Enqueue a scheduled job for execution. Called by both the cron timer
   * (in addScheduledJob) and the manual trigger endpoint. ScheduledJobRun.start()
   * atomically rejects the call if the job already has a run in flight.
   *
   * @param {number} jobId - scheduled_jobs.id
   * @returns {Promise<object|null>} the created run row, or null if skipped
   *   because a run is already in flight for this job.
   */
  async enqueueScheduledJob(jobId: number) {
    const { ScheduledJobRun } = await import("../../models/scheduledJobRun.ts");

    const run = await ScheduledJobRun.start(jobId);
    // if start returns null, skip enqueuing, schueduled job already has a run in flight
    if (!run) return null;

    this.#scheduledJobQueue.add(() =>
      this.#runScheduledJobWorker(jobId, run.id).catch(async (err) => {
        this.#log(`Scheduled job ${jobId} failed: ${err.message}`);
        await ScheduledJobRun.failIfNotTerminal(run.id, err.message);
      })
    );
    return run;
  }

  /**
   * Spawn the run-scheduled-job worker for a given run and resolve when it
   * exits so p-queue can advance. The worker reads its payload from an IPC
   * `process.on("message", ...)` handler.
   *
   * @param {number} jobId
   * @param {number} runId
   * @returns {Promise<void>}
   */
  async #runScheduledJobWorker(jobId: number, runId: number) {
    const scriptPath = path.resolve(
      this.jobsRoot,
      `run-scheduled-job.${this.jobExtension}`
    );
    const { worker, jobId: workerId } = await this.spawnWorker(scriptPath);

    const active =
      this.#scheduledJobWorkers.get(jobId) ?? new Set<ChildProcess>();
    active.add(worker);
    this.#scheduledJobWorkers.set(jobId, active);

    try {
      worker.send({ jobId, runId });
      await new Promise<void>((resolve, reject) => {
        worker.on("exit", (code, signal) => {
          // SIGTERM is sent by removeScheduledJob when the job is deleted
          // mid-run; treat that as a normal exit rather than a worker failure.
          if (code === 0 || code == null || signal === "SIGTERM") {
            resolve();
          } else {
            reject(new Error(`Worker exited with code ${code}`));
          }
        });
        worker.on("error", reject);
      });
    } finally {
      const workers = this.#scheduledJobWorkers.get(jobId);
      if (workers) {
        workers.delete(worker);
        if (workers.size === 0) this.#scheduledJobWorkers.delete(jobId);
      }
      await this.removeJob(workerId).catch(() => {});
    }
  }
}
