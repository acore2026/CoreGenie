import type { Prisma } from "@prisma/client";
import prisma from "../utils/prisma/index.ts";
import { errorMessage } from "../utils/errors/message.ts";

const CacheData = {
  new: async function (inputs: Prisma.cache_dataCreateInput) {
    try {
      const cache = await prisma.cache_data.create({
        data: inputs,
      });
      return { cache, message: null };
    } catch (error) {
      console.error(errorMessage(error));
      return { cache: null, message: errorMessage(error) };
    }
  },

  get: async function (
    clause: Prisma.cache_dataWhereInput = {},
    limit: number | null = null,
    orderBy: Prisma.cache_dataFindManyArgs["orderBy"] | null = null
  ) {
    try {
      const cache = await prisma.cache_data.findFirst({
        where: clause,
        ...(limit !== null ? { take: limit } : {}),
        ...(orderBy !== null ? { orderBy } : {}),
      });
      return cache || null;
    } catch (error) {
      console.error(errorMessage(error));
      return null;
    }
  },

  delete: async function (clause: Prisma.cache_dataWhereInput = {}) {
    try {
      await prisma.cache_data.deleteMany({
        where: clause,
      });
      return true;
    } catch (error) {
      console.error(errorMessage(error));
      return false;
    }
  },

  where: async function (
    clause: Prisma.cache_dataWhereInput = {},
    limit: number | null = null,
    orderBy: Prisma.cache_dataFindManyArgs["orderBy"] | null = null
  ) {
    try {
      const caches = await prisma.cache_data.findMany({
        where: clause,
        ...(limit !== null ? { take: limit } : {}),
        ...(orderBy !== null ? { orderBy } : {}),
      });
      return caches;
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },

  count: async function (clause: Prisma.cache_dataWhereInput = {}) {
    try {
      const count = await prisma.cache_data.count({
        where: clause,
      });
      return count;
    } catch (error) {
      console.error(errorMessage(error));
      return 0;
    }
  },
};

export { CacheData };
