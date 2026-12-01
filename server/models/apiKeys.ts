import { createApiSecret } from "../utils/apiSecret.ts";
import type { Prisma } from "@prisma/client";
import prisma from "../utils/prisma/index.ts";
import { errorMessage } from "../utils/errors/message.ts";

const ApiKey = {
  tablename: "api_keys",
  writable: ["name"],

  makeSecret: () => {
    return createApiSecret();
  },

  create: async function (
    createdByUserId: number | null = null,
    name: string | null = null
  ) {
    try {
      const normalizedName =
        typeof name === "string" && name.trim().length > 0 ? name.trim() : null;
      const apiKey = await prisma.api_keys.create({
        data: {
          name: normalizedName,
          secret: this.makeSecret(),
          createdBy: createdByUserId,
        },
      });

      return { apiKey, error: null };
    } catch (error) {
      console.error("FAILED TO CREATE API KEY.", errorMessage(error));
      return { apiKey: null, error: errorMessage(error) };
    }
  },

  get: async function (clause: Prisma.api_keysWhereInput = {}) {
    try {
      const apiKey = await prisma.api_keys.findFirst({ where: clause });
      return apiKey;
    } catch (error) {
      console.error("FAILED TO GET API KEY.", errorMessage(error));
      return null;
    }
  },

  count: async function (clause: Prisma.api_keysWhereInput = {}) {
    try {
      const count = await prisma.api_keys.count({ where: clause });
      return count;
    } catch (error) {
      console.error("FAILED TO COUNT API KEYS.", errorMessage(error));
      return 0;
    }
  },

  delete: async function (clause: Prisma.api_keysWhereInput = {}) {
    try {
      await prisma.api_keys.deleteMany({ where: clause });
      return true;
    } catch (error) {
      console.error("FAILED TO DELETE API KEY.", errorMessage(error));
      return false;
    }
  },

  where: async function (
    clause: Prisma.api_keysWhereInput = {},
    limit?: number
  ) {
    try {
      const apiKeys = await prisma.api_keys.findMany({
        where: clause,
        take: limit,
      });
      return apiKeys;
    } catch (error) {
      console.error("FAILED TO GET API KEYS.", errorMessage(error));
      return [];
    }
  },

  whereWithUser: async function (
    clause: Prisma.api_keysWhereInput = {},
    limit?: number
  ) {
    try {
      const { User } = await import("./user.ts");
      const apiKeys = await this.where(clause, limit);

      const keys = [];
      for (const apiKey of apiKeys) {
        const user = apiKey.createdBy
          ? await User.get({ id: apiKey.createdBy })
          : null;
        keys.push(
          user
            ? {
                ...apiKey,
                createdBy: {
                  id: user.id,
                  username: user.username,
                  role: user.role,
                },
              }
            : apiKey
        );
      }
      return keys;
    } catch (error) {
      console.error("FAILED TO GET API KEYS WITH USER.", errorMessage(error));
      return [];
    }
  },
};

export { ApiKey };
