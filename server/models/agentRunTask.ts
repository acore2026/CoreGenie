import type { agent_run_tasks, Prisma } from "@prisma/client";
import prisma from "../utils/prisma/index.ts";
import { safeJsonParse } from "../utils/http/index.ts";
import { withPrismaRetry } from "../utils/prismaRetry.ts";

type TaskJsonFields = Pick<
  agent_run_tasks,
  | "dependsOn"
  | "allowedToolIds"
  | "requiredCapabilities"
  | "successCriteria"
  | "budget"
>;
type TaskUpdate = Omit<
  Prisma.agent_run_tasksUncheckedUpdateInput,
  keyof TaskJsonFields
> &
  Partial<Record<keyof TaskJsonFields, unknown>>;
interface PlanTask {
  id: string;
  parentTaskId?: string | null;
  title: string;
  objective: string;
  assignedAgentId?: number | null;
  dependsOn?: string[];
  allowedToolIds?: string[];
  requiredCapabilities?: string[];
  successCriteria?: string[];
  acceptsPartialDependencies?: boolean;
  writeIntent?: boolean;
  maxAttempts?: number;
  budget?: Record<string, unknown>;
}
interface ProgressTask {
  id: string;
  title: string;
  status: string;
  detail?: string | null;
}

function normalizeTask(row: agent_run_tasks | null) {
  if (!row) return null;
  return {
    ...row,
    dependsOn: safeJsonParse(row.dependsOn, []),
    allowedToolIds: safeJsonParse(row.allowedToolIds, []),
    requiredCapabilities: safeJsonParse(row.requiredCapabilities, []),
    successCriteria: safeJsonParse(row.successCriteria, []),
    budget: safeJsonParse(row.budget, {}),
  };
}

function serializeJsonFields(
  input: Partial<Record<keyof TaskJsonFields, unknown>>
): Partial<TaskJsonFields> {
  const result: Partial<TaskJsonFields> = {};
  for (const key of [
    "dependsOn",
    "allowedToolIds",
    "requiredCapabilities",
    "successCriteria",
    "budget",
  ] as const) {
    if (Object.hasOwn(input, key))
      result[key] = JSON.stringify(input[key] || (key === "budget" ? {} : []));
  }
  return result;
}

const AgentRunTask = {
  list: async function (runId: string) {
    const rows = await prisma.agent_run_tasks.findMany({
      where: { run_id: String(runId) },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    return rows.map(normalizeTask);
  },

  get: async function (id: string) {
    return normalizeTask(
      await prisma.agent_run_tasks.findUnique({ where: { id: String(id) } })
    );
  },

  upsertPlan: async function (runId: string, tasks: PlanTask[] = []) {
    const rows = [];
    for (const task of tasks) {
      const data = {
        parent_task_id: task.parentTaskId || null,
        title: task.title,
        objective: task.objective,
        agent_id: task.assignedAgentId ? Number(task.assignedAgentId) : null,
        ...serializeJsonFields({
          dependsOn: task.dependsOn || [],
          allowedToolIds: task.allowedToolIds || [],
          requiredCapabilities: task.requiredCapabilities || [],
          successCriteria: task.successCriteria || [],
          budget: task.budget || {},
        }),
        acceptsPartialDependencies: Boolean(task.acceptsPartialDependencies),
        writeIntent: Boolean(task.writeIntent),
        maxAttempts: Number(task.maxAttempts) || 2,
        lastUpdatedAt: new Date(),
      };
      const row = await withPrismaRetry(() =>
        prisma.agent_run_tasks.upsert({
          where: { id: String(task.id) },
          create: {
            id: String(task.id),
            run_id: String(runId),
            ...data,
          },
          update: data,
        })
      );
      rows.push(normalizeTask(row));
    }
    return rows;
  },

  saveProgressPlan: async function (runId: string, tasks: ProgressTask[]) {
    const prefix = `${runId}:plan:`;
    return withPrismaRetry(() =>
      prisma.$transaction(
        async (client) => {
          const previous = await client.agent_run_tasks.findMany({
            where: { run_id: String(runId) },
          });
          const incoming = new Set(tasks.map((task) => `${prefix}${task.id}`));
          if (previous.some((task) => !incoming.has(task.id)))
            throw new Error("请保留已有任务；不再需要的步骤请标记为跳过。");
          const rows = [];
          for (const [order, task] of tasks.entries()) {
            const id = `${prefix}${task.id}`;
            const old = previous.find((item) => item.id === id);
            const data = {
              title: task.title,
              objective: task.title,
              status: task.status,
              progress: task.detail || null,
              error: task.status === "failed" ? task.detail || null : null,
              resultSummary:
                task.status === "completed" ? task.detail || task.title : null,
              budget: JSON.stringify({ planOrder: order }),
              startedAt:
                old?.startedAt ||
                (task.status === "running" ? new Date() : null),
              completedAt: ["completed", "failed", "skipped"].includes(
                task.status
              )
                ? old?.completedAt || new Date()
                : null,
              lastUpdatedAt: new Date(),
            };
            rows.push(
              normalizeTask(
                await client.agent_run_tasks.upsert({
                  where: { id },
                  create: { id, run_id: String(runId), ...data },
                  update: data,
                })
              )
            );
          }
          return rows;
        },
        { maxWait: 30_000, timeout: 60_000 }
      )
    );
  },

  update: async function (id: string, data: TaskUpdate = {}) {
    const {
      dependsOn,
      allowedToolIds,
      requiredCapabilities,
      successCriteria,
      budget,
      ...columns
    } = data;
    return normalizeTask(
      await withPrismaRetry(() =>
        prisma.agent_run_tasks.update({
          where: { id: String(id) },
          data: {
            ...columns,
            ...serializeJsonFields(data),
            lastUpdatedAt: new Date(),
          },
        })
      )
    );
  },

  reconcileTerminal: async function (runId: string, status = "failed") {
    await withPrismaRetry(() =>
      prisma.agent_run_tasks.updateMany({
        where: {
          run_id: String(runId),
          status: { in: ["pending", "queued", "running", "retrying"] },
        },
        data: {
          status,
          error: "The run ended before this task completed.",
          completedAt: new Date(),
          lastUpdatedAt: new Date(),
        },
      })
    );
  },
};

export { AgentRunTask, normalizeTask };
