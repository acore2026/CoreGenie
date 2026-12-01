import type { Prisma, scheduled_jobs } from "@prisma/client";
import prisma from "../utils/prisma/index.ts";
import { errorMessage } from "../utils/errors/message.ts";
import later from "@breejs/later";
import cronValidateModule from "cron-validate";
const cronValidate = cronValidateModule.default ?? cronValidateModule;
import { scheduledJobTools } from "./scheduledJob/tools.ts";
import { parseJsonObject } from "../utils/http/jsonObject.ts";
import { nextRunAt as nextVisualRunAt } from "../utils/scheduleRules.ts";

type ScheduleConfig = {
  type?: string;
  scheduledAt?: string;
  [key: string]: unknown;
};
type JobInput = Partial<
  Pick<
    scheduled_jobs,
    | "name"
    | "prompt"
    | "schedule"
    | "enabled"
    | "workspace_id"
    | "agent_id"
    | "scheduleType"
    | "timezone"
    | "created_by"
  >
> & { tools?: string[] | null; scheduleConfig?: ScheduleConfig | null };

// Use UTC time for cron interpretation. This ensures consistent behavior
// regardless of server timezone (e.g., when running in containers).
// The frontend is responsible for converting user's local time to UTC
// when creating/editing schedules, and converting UTC back to local time
// when displaying.
later.date.UTC();

const ScheduledJob = {
  writable: [
    "name",
    "prompt",
    "tools",
    "schedule",
    "enabled",
    "workspace_id",
    "agent_id",
    "scheduleType",
    "scheduleConfig",
    "timezone",
    "created_by",
  ] as const,

  /**
   * Maximum number of scheduled jobs that can be enabled at once.
   * null = no limit. Set to a positive integer to cap concurrent active jobs;
   * attempting to enable a job past the cap will be rejected at the API layer.
   * @todo: add a configuration option for this
   * @type {number|null}
   */
  MAX_ACTIVE: null as number | null,

  /**
   * Compute the next run time from a cron expression.
   * Uses @breejs/later which is already available via Bree.
   * @param {string} cronExpression
   * @returns {Date|null}
   */
  computeNextRunAt: function (
    cronExpression: string,
    scheduleConfig: ScheduleConfig | string | null = null,
    after = new Date()
  ) {
    const visualConfig =
      typeof scheduleConfig === "string"
        ? parseJsonObject(scheduleConfig)
        : scheduleConfig;
    if (visualConfig?.type) return nextVisualRunAt(visualConfig, after);
    try {
      const sched = later.parse.cron(cronExpression);
      const next = later.schedule(sched).next(1);
      return next || null;
    } catch (error) {
      console.error(
        "Failed to compute next run time from cron:",
        errorMessage(error)
      );
      return null;
    }
  },

  /**
   * Validate a cron expression.
   * Uses cron-validate which is already available via Bree.
   * @param {string} cronExpression
   * @returns {boolean}
   */
  isValidCron: function (cronExpression: string) {
    try {
      return cronValidate(cronExpression).isValid();
    } catch {
      return false;
    }
  },

  create: async function ({
    name,
    prompt,
    tools = null,
    schedule,
    workspace_id = null,
    agent_id = null,
    scheduleType = "recurring",
    scheduleConfig = null,
    timezone = "UTC",
    created_by = null,
  }: JobInput = {}) {
    try {
      const serializedConfig = scheduleConfig
        ? JSON.stringify(scheduleConfig)
        : "{}";
      const internalSchedule = schedule || scheduleConfig?.scheduledAt || "";
      const nextRunAt = this.computeNextRunAt(internalSchedule, scheduleConfig);
      const job = await prisma.scheduled_jobs.create({
        data: {
          name: String(name),
          prompt: String(prompt),
          workspace_id: workspace_id ? Number(workspace_id) : null,
          agent_id: agent_id ? Number(agent_id) : null,
          created_by: created_by ? Number(created_by) : null,
          tools: tools ? JSON.stringify(tools) : null,
          schedule: String(internalSchedule),
          scheduleType: String(scheduleType),
          scheduleConfig: serializedConfig,
          timezone: String(timezone || "UTC"),
          nextRunAt,
        },
      });
      return { job, error: null };
    } catch (error) {
      console.error("Failed to create scheduled job:", errorMessage(error));
      return { job: null, error: errorMessage(error) };
    }
  },

  update: async function (id: number, data: JobInput = {}) {
    try {
      const updates: Partial<scheduled_jobs> = {};
      for (const key of this.writable) {
        if (!Object.hasOwn(data, key)) continue;
        if (key === "tools")
          updates.tools = data.tools ? JSON.stringify(data.tools) : null;
        else if (key === "scheduleConfig")
          updates.scheduleConfig = JSON.stringify(data.scheduleConfig || {});
        else Object.assign(updates, { [key]: data[key] });
      }

      // Recompute nextRunAt if schedule changed
      if (updates.schedule || updates.scheduleConfig) {
        const current = await this.get({ id: Number(id) });
        const schedule = updates.schedule ?? current?.schedule;
        const scheduleConfig =
          updates.scheduleConfig ?? current?.scheduleConfig;
        updates.nextRunAt = this.computeNextRunAt(
          schedule ?? "",
          scheduleConfig
        );
      }

      updates.updatedAt = new Date();

      const job = await prisma.scheduled_jobs.update({
        where: { id: Number(id) },
        data: updates,
      });
      return { job, error: null };
    } catch (error) {
      console.error("Failed to update scheduled job:", errorMessage(error));
      return { job: null, error: errorMessage(error) };
    }
  },

  get: async function (clause: Prisma.scheduled_jobsWhereInput = {}) {
    try {
      const job = await prisma.scheduled_jobs.findFirst({ where: clause });
      return job || null;
    } catch (error) {
      console.error("Failed to get scheduled job:", errorMessage(error));
      return null;
    }
  },

  async withLatestRun(where: Prisma.scheduled_jobsWhereInput) {
    try {
      return await prisma.scheduled_jobs.findMany({
        where,
        orderBy: { createdAt: "desc" },
        include: { runs: { take: 1, orderBy: { startedAt: "desc" } } },
      });
    } catch (error) {
      console.error("Failed to query scheduled jobs:", errorMessage(error));
      return [];
    }
  },

  where: async function (
    clause: Prisma.scheduled_jobsWhereInput = {},
    limit: number | null = null,
    orderBy: Prisma.scheduled_jobsFindManyArgs["orderBy"] | null = null,
    include: Prisma.scheduled_jobsInclude = {}
  ) {
    try {
      const results = await prisma.scheduled_jobs.findMany({
        where: clause,
        ...(limit !== null ? { take: limit } : {}),
        ...(orderBy !== null
          ? { orderBy }
          : { orderBy: { createdAt: "desc" } }),
        ...(Object.keys(include).length > 0 ? { include } : {}),
      });
      return results;
    } catch (error) {
      console.error("Failed to query scheduled jobs:", errorMessage(error));
      return [];
    }
  },

  delete: async function (id: number) {
    try {
      await prisma.scheduled_jobs.delete({ where: { id: Number(id) } });
      return true;
    } catch (error) {
      console.error("Failed to delete scheduled job:", errorMessage(error));
      return false;
    }
  },

  allEnabled: async function () {
    try {
      return await prisma.scheduled_jobs.findMany({
        where: { enabled: true },
      });
    } catch (error) {
      console.error(
        "Failed to get enabled scheduled jobs:",
        errorMessage(error)
      );
      return [];
    }
  },

  /**
   * Count enabled scheduled jobs, optionally excluding a single job by id.
   * `excludeId` is used by canActivate so that re-saving an already-enabled job
   * is not double-counted against the limit.
   * @param {number|null} excludeId
   * @returns {Promise<number>}
   */
  countActive: async function (excludeId: number | null = null) {
    try {
      return await prisma.scheduled_jobs.count({
        where: {
          enabled: true,
          ...(excludeId != null ? { NOT: { id: Number(excludeId) } } : {}),
        },
      });
    } catch (error) {
      console.error(
        "Failed to count active scheduled jobs:",
        errorMessage(error)
      );
      return 0;
    }
  },

  /**
   * Check whether a job can be activated without exceeding MAX_ACTIVE.
   * Pass `excludeId` when re-saving an existing job to avoid counting it twice.
   * @param {{ excludeId?: number|null }} [opts]
   * @returns {Promise<{ allowed: boolean, limit: number|null, current: number }>}
   */
  canActivate: async function ({
    excludeId = null,
  }: { excludeId?: number | null } = {}) {
    const limit = this.MAX_ACTIVE;
    if (limit == null) {
      return { allowed: true, limit: null, current: 0 };
    }
    const current = await this.countActive(excludeId);
    return { allowed: current < limit, limit, current };
  },

  /**
   * Recompute nextRunAt from the current time.
   * Used on cold startup to correct stale nextRunAt values.
   * @param {number} id
   */
  recomputeNextRunAt: async function (id: number) {
    try {
      const job = await this.get({ id: Number(id) });
      if (!job) return;

      if (job.scheduleType === "once" && job.nextRunAt) return;
      const nextRunAt = this.computeNextRunAt(job.schedule, job.scheduleConfig);
      if (!nextRunAt) return;

      await prisma.scheduled_jobs.update({
        where: { id: Number(id) },
        data: { nextRunAt, updatedAt: new Date() },
      });
    } catch (error) {
      console.error("Failed to recompute nextRunAt:", errorMessage(error));
    }
  },

  /**
   * Update lastRunAt and nextRunAt after a job run.
   * @param {number} id
   */
  markRunStarted: async function (id: number) {
    try {
      const job = await this.get({ id: Number(id) });
      if (!job) return;
      const visualConfig = parseJsonObject(job.scheduleConfig);
      await prisma.scheduled_jobs.update({
        where: { id: Number(id) },
        data: {
          lastRunAt: new Date(),
          ...(!visualConfig?.type
            ? { nextRunAt: this.computeNextRunAt(job.schedule) }
            : {}),
          updatedAt: new Date(),
        },
      });
    } catch (error) {
      console.error(
        "Failed to update scheduled job timestamp:",
        errorMessage(error)
      );
    }
  },

  claimScheduledTrigger: async function (id: number, now = new Date()) {
    try {
      return await prisma.$transaction(async (tx) => {
        const job = await tx.scheduled_jobs.findFirst({
          where: { id: Number(id), enabled: true },
        });
        if (!job?.nextRunAt || job.nextRunAt.getTime() > now.getTime())
          return null;

        if (job.scheduleType === "once") {
          return await tx.scheduled_jobs.update({
            where: { id: job.id },
            data: { enabled: false, nextRunAt: null, updatedAt: now },
          });
        }

        const nextRunAt = this.computeNextRunAt(
          job.schedule,
          job.scheduleConfig,
          new Date(Math.max(now.getTime(), job.nextRunAt.getTime()))
        );
        if (!nextRunAt) return null;
        return await tx.scheduled_jobs.update({
          where: { id: job.id },
          data: { nextRunAt, updatedAt: now },
        });
      });
    } catch (error) {
      console.error(
        "Failed to claim scheduled job trigger:",
        errorMessage(error)
      );
      return null;
    }
  },

  deferOneTimeTrigger: async function (id: number, delayMs = 60_000) {
    try {
      return await prisma.scheduled_jobs.update({
        where: { id: Number(id) },
        data: {
          enabled: true,
          nextRunAt: new Date(Date.now() + Math.max(1_000, Number(delayMs))),
          updatedAt: new Date(),
        },
      });
    } catch (error) {
      console.error(
        "Failed to defer one-time scheduled job:",
        errorMessage(error)
      );
      return null;
    }
  },

  ...scheduledJobTools,
};

export { ScheduledJob };
