import type { Prisma } from "@prisma/client";
import prisma from "../utils/prisma/index.js";
import { errorMessage } from "../utils/errors/message.ts";

const WorkspaceUser = {
  createMany: async function (userId: number, workspaceIds: number[] = []) {
    if (workspaceIds.length === 0) return;
    try {
      await prisma.$transaction(
        workspaceIds.map((workspaceId) =>
          prisma.workspace_users.create({
            data: { user_id: userId, workspace_id: workspaceId },
          })
        )
      );
    } catch (error) {
      console.error(errorMessage(error));
    }
    return;
  },

  /**
   * Create many workspace users.
   * @param {Array<number>} userIds - An array of user IDs to create workspace users for.
   * @param {number} workspaceId - The ID of the workspace to create workspace users for.
   * @returns {Promise<void>} A promise that resolves when the workspace users are created.
   */
  createManyUsers: async function (
    userIds: number[] = [],
    workspaceId: number
  ) {
    if (userIds.length === 0) return;
    try {
      await prisma.$transaction(
        userIds.map((userId) =>
          prisma.workspace_users.create({
            data: {
              user_id: Number(userId),
              workspace_id: Number(workspaceId),
            },
          })
        )
      );
    } catch (error) {
      console.error(errorMessage(error));
    }
    return;
  },

  create: async function (userId = 0, workspaceId = 0) {
    try {
      await prisma.workspace_users.create({
        data: { user_id: Number(userId), workspace_id: Number(workspaceId) },
      });
      return true;
    } catch (error) {
      console.error(
        "FAILED TO CREATE WORKSPACE_USER RELATIONSHIP.",
        errorMessage(error)
      );
      return false;
    }
  },

  get: async function (clause: Prisma.workspace_usersWhereInput = {}) {
    try {
      const result = await prisma.workspace_users.findFirst({ where: clause });
      return result || null;
    } catch (error) {
      console.error(errorMessage(error));
      return null;
    }
  },

  where: async function (
    clause: Prisma.workspace_usersWhereInput = {},
    limit: number | null = null
  ) {
    try {
      const results = await prisma.workspace_users.findMany({
        where: clause,
        ...(limit !== null ? { take: limit } : {}),
      });
      return results;
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },

  count: async function (clause: Prisma.workspace_usersWhereInput = {}) {
    try {
      const count = await prisma.workspace_users.count({ where: clause });
      return count;
    } catch (error) {
      console.error(errorMessage(error));
      return 0;
    }
  },

  delete: async function (clause: Prisma.workspace_usersWhereInput = {}) {
    try {
      await prisma.workspace_users.deleteMany({ where: clause });
    } catch (error) {
      console.error(errorMessage(error));
    }
    return;
  },
};

export { WorkspaceUser };
