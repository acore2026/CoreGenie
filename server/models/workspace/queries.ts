import type { Prisma, users, workspaces } from "@prisma/client";
import prisma from "../../utils/prisma/index.ts";
import { errorMessage } from "../../utils/errors/message.ts";
import {
  getLLMProviderClass,
  getBaseLLMProviderModel,
} from "../../utils/helpers/index.ts";
import { WorkspaceUser } from "../workspaceUsers.ts";
import { User } from "../user.ts";
import { Document } from "../documents.ts";
import { ROLES } from "../../utils/middleware/multiUserProtected.ts";
type Viewer = Pick<users, "id" | "role">;
export const workspaceQueries = {
  getWithUser: async function (
    user: Viewer | null,
    clause: Prisma.workspacesWhereInput = {}
  ) {
    if (!user) return null;
    if ([ROLES.admin, ROLES.manager].includes(user.role))
      return this.get(clause);

    try {
      const workspace = await prisma.workspaces.findFirst({
        where: {
          ...clause,
          workspace_users: {
            some: {
              user_id: user?.id,
            },
          },
        },
        include: {
          workspace_users: true,
          documents: true,
        },
      });

      if (!workspace) return null;

      return {
        ...workspace,
        documents: await Document.forWorkspace(workspace.id),
        contextWindow: this._getContextWindow(workspace),
        currentContextTokenCount: await this._getCurrentContextTokenCount(
          workspace.id
        ),
      };
    } catch (error) {
      console.error(errorMessage(error));
      return null;
    }
  },

  accessForUser: async function (
    user: Viewer | null = null,
    workspace: Pick<workspaces, "id" | "accessMode"> | null = null
  ) {
    if (!workspace || !user) return null;
    if ([ROLES.admin, ROLES.manager].includes(user.role)) return "manager";
    const membership = await WorkspaceUser.get({
      user_id: Number(user.id),
      workspace_id: Number(workspace.id),
    });
    if (membership) return "member";
    if (workspace.accessMode === "public_collaborative")
      return "public_collaborator";
    if (workspace.accessMode === "public_readonly") return "public_readonly";
    return null;
  },

  getAccessibleWithUser: async function (
    user: Viewer | null,
    clause: Prisma.workspacesWhereInput = {}
  ) {
    const workspace = await this.get(clause);
    if (!workspace) return null;
    const viewerAccess = await this.accessForUser(user, workspace);
    if (!viewerAccess) return null;
    if (viewerAccess === "public_readonly") {
      return {
        ...workspace,
        documents: [],
        currentContextTokenCount: 0,
        viewerAccess,
      };
    }
    return { ...workspace, viewerAccess };
  },

  /**
   * Get the total token count of all parsed files in a workspace/thread
   * @param {number} workspaceId - The ID of the workspace
   * @param {number|null} threadId - Optional thread ID to filter by
   * @returns {Promise<number>} Total token count of all files
   * @private
   */
  async _getCurrentContextTokenCount(
    workspaceId: number,
    threadId: number | null = null
  ) {
    const { WorkspaceParsedFiles } = await import("../workspaceParsedFiles.ts");
    return await WorkspaceParsedFiles.totalTokenCount({
      workspaceId: Number(workspaceId),
      threadId: threadId ? Number(threadId) : null,
    });
  },

  /**
   * Get the context window size for a workspace based on its provider and model settings.
   * If the workspace has no provider/model set, falls back to system defaults.
   * @param {Workspace} workspace - The workspace to get context window for
   * @returns {number|null} The context window size in tokens (defaults to null if no provider/model found)
   * @private
   */
  _getContextWindow: function (
    workspace: Pick<workspaces, "chatProvider" | "chatModel">
  ) {
    const provider = workspace.chatProvider || process.env.LLM_PROVIDER || null;
    const LLMProvider = getLLMProviderClass({ provider });
    const model =
      workspace.chatModel || getBaseLLMProviderModel({ provider }) || null;

    if (!provider || !model) return null;
    return LLMProvider?.promptWindowLimit?.(model) || null;
  },

  get: async function (clause: Prisma.workspacesWhereInput = {}) {
    try {
      const workspace = await prisma.workspaces.findFirst({
        where: clause,
        include: {
          documents: true,
        },
      });

      if (!workspace) return null;
      return {
        ...workspace,
        contextWindow: this._getContextWindow(workspace),
        currentContextTokenCount: await this._getCurrentContextTokenCount(
          workspace.id
        ),
      };
    } catch (error) {
      console.error(errorMessage(error));
      return null;
    }
  },

  delete: async function (clause: Prisma.workspacesWhereUniqueInput) {
    try {
      await prisma.workspaces.delete({
        where: clause,
      });
      return true;
    } catch (error) {
      console.error(errorMessage(error));
      return false;
    }
  },

  where: async function (
    clause: Prisma.workspacesWhereInput = {},
    limit: number | null = null,
    orderBy: Prisma.workspacesFindManyArgs["orderBy"] | null = null
  ) {
    try {
      const results = await prisma.workspaces.findMany({
        where: clause,
        ...(limit !== null ? { take: limit } : {}),
        ...(orderBy !== null ? { orderBy } : {}),
      });
      return results;
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },

  whereWithUser: async function (
    user: Viewer,
    clause: Prisma.workspacesWhereInput = {},
    limit: number | null = null,
    orderBy: Prisma.workspacesFindManyArgs["orderBy"] | null = null
  ) {
    if ([ROLES.admin, ROLES.manager].includes(user.role))
      return await this.where(clause, limit, orderBy);

    try {
      const workspaces = await prisma.workspaces.findMany({
        where: {
          ...clause,
          workspace_users: {
            some: {
              user_id: user.id,
            },
          },
        },
        ...(limit !== null ? { take: limit } : {}),
        ...(orderBy !== null ? { orderBy } : {}),
      });
      return workspaces;
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },

  whereAccessibleWithUser: async function (
    user: Viewer,
    clause: Prisma.workspacesWhereInput = {},
    limit: number | null = null,
    orderBy: Prisma.workspacesFindManyArgs["orderBy"] | null = null
  ) {
    if ([ROLES.admin, ROLES.manager].includes(user?.role)) {
      const workspaces = await this.where(clause, limit, orderBy);
      return workspaces.map((workspace) => ({
        ...workspace,
        viewerAccess: "manager",
      }));
    }
    if (!user?.id) return [];
    try {
      const workspaces = await prisma.workspaces.findMany({
        where: {
          ...clause,
          OR: [
            { accessMode: { in: ["public_readonly", "public_collaborative"] } },
            { workspace_users: { some: { user_id: Number(user.id) } } },
          ],
        },
        ...(limit !== null ? { take: limit } : {}),
        ...(orderBy !== null ? { orderBy } : {}),
        include: { workspace_users: true },
      });
      return workspaces.map(
        ({ workspace_users: memberships, ...workspace }) => {
          const member = memberships.some(
            (membership) => membership.user_id === Number(user.id)
          );
          return {
            ...workspace,
            viewerAccess: member
              ? "member"
              : workspace.accessMode === "public_collaborative"
                ? "public_collaborator"
                : "public_readonly",
          };
        }
      );
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },

  whereWithUsers: async function (
    clause: Prisma.workspacesWhereInput = {},
    limit: number | null = null,
    orderBy: Prisma.workspacesFindManyArgs["orderBy"] | null = null
  ) {
    try {
      const workspaces = await this.where(clause, limit, orderBy);
      const result = [];
      for (const workspace of workspaces) {
        const userIds = (
          await WorkspaceUser.where({ workspace_id: Number(workspace.id) })
        ).map((rel) => rel.user_id);
        result.push({ ...workspace, userIds });
      }
      return result;
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },

  /**
   * Get all users for a workspace.
   * @param {number} workspaceId - The ID of the workspace to get users for.
   * @returns {Promise<Array<{userId: number, username: string, role: string}>>} A promise that resolves to an array of user objects.
   */
  workspaceUsers: async function (workspaceId: number) {
    try {
      const users = (
        await WorkspaceUser.where({ workspace_id: Number(workspaceId) })
      ).map((rel) => rel);

      const usersById = await User.where({
        id: { in: users.map((user) => user.user_id) },
      });

      const userInfo = usersById.map((user) => {
        const workspaceUser = users.find((u) => u.user_id === user.id);
        return {
          userId: user.id,
          username: user.username,
          role: user.role,
          lastUpdatedAt: workspaceUser?.lastUpdatedAt,
        };
      });

      return userInfo;
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },

  /**
   * Update the users for a workspace. Will remove all existing users and replace them with the new list.
   * @param {number} workspaceId - The ID of the workspace to update.
   * @param {number[]} userIds - An array of user IDs to add to the workspace.
   * @returns {Promise<{success: boolean, error: string | null}>} A promise that resolves to an object containing the success status and an error message if applicable.
   */
  updateUsers: async function (workspaceId: number, userIds: number[] = []) {
    try {
      await WorkspaceUser.delete({ workspace_id: Number(workspaceId) });
      await WorkspaceUser.createManyUsers(userIds, workspaceId);
      return { success: true, error: null };
    } catch (error) {
      console.error(errorMessage(error));
      return { success: false, error: errorMessage(error) };
    }
  },
};
