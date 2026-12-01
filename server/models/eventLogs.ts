import type { Prisma } from "@prisma/client";
import prisma from "../utils/prisma/index.ts";
import { errorMessage } from "../utils/errors/message.ts";

const EventLogs = {
  logEvent: async function (
    event: string,
    metadata: unknown = {},
    userId: number | string | null = null
  ) {
    try {
      const eventLog = await prisma.event_logs.create({
        data: {
          event,
          metadata: metadata ? JSON.stringify(metadata) : null,
          userId: userId ? Number(userId) : null,
          occurredAt: new Date(),
        },
      });
      console.log(`\x1b[32m[Event Logged]\x1b[0m - ${event}`);
      return { eventLog, message: null };
    } catch (error) {
      console.error(
        `\x1b[31m[Event Logging Failed]\x1b[0m - ${event}`,
        errorMessage(error)
      );
      return { eventLog: null, message: errorMessage(error) };
    }
  },

  getByEvent: async function (
    event: string,
    limit: number | null = null,
    orderBy: Prisma.event_logsFindManyArgs["orderBy"] | null = null
  ) {
    try {
      const logs = await prisma.event_logs.findMany({
        where: { event },
        ...(limit !== null ? { take: limit } : {}),
        ...(orderBy !== null
          ? { orderBy }
          : { orderBy: { occurredAt: "desc" } }),
      });
      return logs;
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },

  getByUserId: async function (
    userId: number,
    limit: number | null = null,
    orderBy: Prisma.event_logsFindManyArgs["orderBy"] | null = null
  ) {
    try {
      const logs = await prisma.event_logs.findMany({
        where: { userId },
        ...(limit !== null ? { take: limit } : {}),
        ...(orderBy !== null
          ? { orderBy }
          : { orderBy: { occurredAt: "desc" } }),
      });
      return logs;
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },

  where: async function (
    clause: Prisma.event_logsWhereInput = {},
    limit: number | null = null,
    orderBy: Prisma.event_logsFindManyArgs["orderBy"] | null = null,
    offset: number | null = null
  ) {
    try {
      const logs = await prisma.event_logs.findMany({
        where: clause,
        ...(limit !== null ? { take: limit } : {}),
        ...(offset !== null ? { skip: offset } : {}),
        ...(orderBy !== null
          ? { orderBy }
          : { orderBy: { occurredAt: "desc" } }),
      });
      return logs;
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },

  whereWithData: async function (
    clause: Prisma.event_logsWhereInput = {},
    limit: number | null = null,
    offset: number | null = null,
    orderBy: Prisma.event_logsFindManyArgs["orderBy"] | null = null
  ) {
    const { User } = await import("./user.ts");

    try {
      const results = await this.where(clause, limit, orderBy, offset);

      const logs = [];
      for (const record of results) {
        const user = record.userId
          ? await User.get({ id: record.userId })
          : null;
        logs.push({
          ...record,
          user: { username: user ? user.username : "unknown user" },
        });
      }
      return logs;
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },

  count: async function (clause: Prisma.event_logsWhereInput = {}) {
    try {
      const count = await prisma.event_logs.count({
        where: clause,
      });
      return count;
    } catch (error) {
      console.error(errorMessage(error));
      return 0;
    }
  },

  delete: async function (clause: Prisma.event_logsWhereInput = {}) {
    try {
      await prisma.event_logs.deleteMany({
        where: clause,
      });
      return true;
    } catch (error) {
      console.error(errorMessage(error));
      return false;
    }
  },
};

export { EventLogs };
