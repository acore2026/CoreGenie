import type { agent_run_events } from "@prisma/client";
import prisma from "../utils/prisma/index.ts";
import { safeJsonParse } from "../utils/http/index.ts";
import { agentRunEventBus } from "../agent-system/eventBus.ts";
import { withPrismaRetry } from "../utils/prismaRetry.ts";
const appendQueues = new Map<string, Promise<unknown>>();

interface RunEvent {
  id: number;
  runId: string;
  version: number;
  type: string;
  payload: unknown;
  createdAt: Date;
}
function normalizeEvent(event: agent_run_events): RunEvent;
function normalizeEvent(event: agent_run_events | null): RunEvent | null;
function normalizeEvent(event: agent_run_events | null) {
  if (!event) return null;
  return {
    id: event.sequence,
    runId: event.run_id,
    version: event.version,
    type: event.type,
    payload: safeJsonParse(event.payload, {}),
    createdAt: event.createdAt,
  };
}

const AgentRunEvent = {
  append: async function (runId: string, type: string, payload: unknown = {}) {
    const id = String(runId);
    const previous = appendQueues.get(id) || Promise.resolve();
    const pending = previous
      .catch(() => null)
      .then(async () => {
        const row = await withPrismaRetry(() =>
          prisma.$transaction(
            async (tx) => {
              const run = await tx.agent_runs.update({
                where: { id },
                data: { nextEventSequence: { increment: 1 } },
                select: { nextEventSequence: true },
              });
              return tx.agent_run_events.create({
                data: {
                  run_id: id,
                  sequence: run.nextEventSequence,
                  version: 2,
                  type: String(type),
                  payload: JSON.stringify(payload || {}),
                },
              });
            },
            { maxWait: 30_000, timeout: 60_000 }
          )
        );
        const event = normalizeEvent(row);
        agentRunEventBus.publish(event);
        return event;
      });
    appendQueues.set(id, pending);
    pending.then(
      () => {
        if (appendQueues.get(id) === pending) appendQueues.delete(id);
      },
      () => {
        if (appendQueues.get(id) === pending) appendQueues.delete(id);
      }
    );
    return pending;
  },

  after: async function (runId: string, sequence = 0, take = 1_000) {
    const rows = await prisma.agent_run_events.findMany({
      where: {
        run_id: String(runId),
        sequence: { gt: Number(sequence) || 0 },
      },
      orderBy: { sequence: "asc" },
      take,
    });
    return rows.map((row) => normalizeEvent(row));
  },

  traceSnapshot: async function (runId: string) {
    const activityTypes = [
      "activity.updated",
      "input.requested",
      "input.resolved",
      "run.started",
    ];
    const resourceTypes = [
      "context.memory.recalled",
      "context.memory.updated",
      "context.rag.recalled",
      "skill.activated",
      "skill.updated",
      "skill.resource.used",
      "skill.script.executed",
    ];
    const [activities, resources] = await Promise.all([
      prisma.agent_run_events.findMany({
        where: { run_id: String(runId), type: { in: activityTypes } },
        orderBy: { sequence: "desc" },
        take: 24,
      }),
      prisma.agent_run_events.findMany({
        where: { run_id: String(runId), type: { in: resourceTypes } },
        orderBy: { sequence: "desc" },
        take: 48,
      }),
    ]);
    return [...activities, ...resources]
      .sort((left, right) => left.sequence - right.sequence)
      .map((row) => normalizeEvent(row));
  },

  latestSequence: async function (runId: string) {
    const run = await prisma.agent_runs.findUnique({
      where: { id: String(runId) },
      select: { nextEventSequence: true },
    });
    return run?.nextEventSequence || 0;
  },
};

export { AgentRunEvent, normalizeEvent };
