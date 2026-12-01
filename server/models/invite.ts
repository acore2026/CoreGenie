import { createApiSecret } from "../utils/apiSecret.ts";
import type { invites, Prisma } from "@prisma/client";
import { safeJsonParse } from "../utils/http/index.ts";

import prisma from "../utils/prisma/index.ts";
import { errorMessage } from "../utils/errors/message.ts";

function invitedWorkspaceIds(encoded: string | null) {
  const ids = safeJsonParse(encoded, []);
  return Array.isArray(ids) ? ids.map(Number).filter(Number.isInteger) : [];
}

const Invite = {
  isActive: (invite: Pick<invites, "status"> | null = null) =>
    !!invite && ["pending", "claimed"].includes(invite.status),

  makeCode: () => {
    return createApiSecret();
  },

  create: async function ({
    createdByUserId = 0,
    workspaceIds = [],
  }: {
    createdByUserId?: number;
    workspaceIds?: number[];
  }) {
    try {
      const invite = await prisma.invites.create({
        data: {
          code: this.makeCode(),
          createdBy: createdByUserId,
          workspaceIds: JSON.stringify(workspaceIds),
        },
      });
      return { invite, error: null };
    } catch (error) {
      console.error("FAILED TO CREATE INVITE.", errorMessage(error));
      return { invite: null, error: errorMessage(error) };
    }
  },

  getOrCreateWorkspaceInvite: async function ({
    createdByUserId,
    workspaceId,
  }: {
    createdByUserId: number;
    workspaceId: number;
  }) {
    const workspaceIds = JSON.stringify([Number(workspaceId)]);
    const existing = await this.get({
      createdBy: Number(createdByUserId),
      workspaceIds,
      status: { in: ["pending", "claimed"] },
    });
    if (existing) return { invite: existing, error: null };
    return this.create({
      createdByUserId: Number(createdByUserId),
      workspaceIds: [Number(workspaceId)],
    });
  },

  workspaceDetails: async function (
    invite: Pick<invites, "workspaceIds"> | null = null
  ) {
    if (!invite?.workspaceIds) return [];
    const { Workspace } = await import("./workspace.ts");
    const workspaceIds = invitedWorkspaceIds(invite.workspaceIds);
    if (workspaceIds.length === 0) return [];

    const workspaces = await Workspace.where({ id: { in: workspaceIds } });
    return workspaces.map(({ id, name, slug }) => ({ id, name, slug }));
  },

  deactivate: async function (inviteId: number | null = null) {
    try {
      const invite = await prisma.invites.findUnique({
        where: { id: Number(inviteId) },
      });
      if (!invite) return { success: false, error: "Invite not found" };

      await prisma.invites.update({
        where: { id: Number(inviteId) },
        data: { status: "disabled" },
      });
      return { success: true, error: null };
    } catch (error) {
      console.error(errorMessage(error));
      return { success: false, error: "Failed to deactivate invite" };
    }
  },

  applyToUser: async function (inviteId: number | null, user: { id: number }) {
    try {
      const invite = await prisma.invites.findUnique({
        where: { id: Number(inviteId) },
      });
      if (!this.isActive(invite))
        return { success: false, error: "Invite is no longer valid." };

      try {
        if (!!invite?.workspaceIds) {
          const { Workspace } = await import("./workspace.ts");
          const { WorkspaceUser } = await import("./workspaceUsers.ts");
          const workspaceIds = (await Workspace.where({})).map(
            (workspace) => workspace.id
          );
          const ids = invitedWorkspaceIds(invite.workspaceIds).filter((id) =>
            workspaceIds.includes(id)
          );
          const existingMemberships = await WorkspaceUser.where({
            user_id: user.id,
            workspace_id: { in: ids },
          });
          const existingWorkspaceIds = new Set(
            existingMemberships.map(({ workspace_id }) => workspace_id)
          );
          const missingWorkspaceIds = ids.filter(
            (id) => !existingWorkspaceIds.has(id)
          );
          if (missingWorkspaceIds.length !== 0)
            await WorkspaceUser.createMany(user.id, missingWorkspaceIds);
        }
      } catch (e) {
        console.error(
          "Could not add user to workspaces automatically",
          errorMessage(e)
        );
      }

      return { success: true, error: null };
    } catch (error) {
      console.error(errorMessage(error));
      return { success: false, error: errorMessage(error) };
    }
  },

  // Backwards-compatible alias for callers outside the web application. An
  // invite is now reusable, so applying it no longer marks it as claimed.
  markClaimed: async function (inviteId: number | null, user: { id: number }) {
    return this.applyToUser(inviteId, user);
  },

  get: async function (clause: Prisma.invitesWhereInput = {}) {
    try {
      const invite = await prisma.invites.findFirst({ where: clause });
      return invite || null;
    } catch (error) {
      console.error(errorMessage(error));
      return null;
    }
  },

  count: async function (clause: Prisma.invitesWhereInput = {}) {
    try {
      const count = await prisma.invites.count({ where: clause });
      return count;
    } catch (error) {
      console.error(errorMessage(error));
      return 0;
    }
  },

  delete: async function (clause: Prisma.invitesWhereInput = {}) {
    try {
      await prisma.invites.deleteMany({ where: clause });
      return true;
    } catch (error) {
      console.error(errorMessage(error));
      return false;
    }
  },

  where: async function (
    clause: Prisma.invitesWhereInput = {},
    limit?: number
  ) {
    try {
      const invites = await prisma.invites.findMany({
        where: clause,
        take: limit || undefined,
      });
      return invites;
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },

  whereWithUsers: async function (
    clause: Prisma.invitesWhereInput = {},
    limit?: number
  ) {
    const { User } = await import("./user.ts");
    try {
      const invites = await this.where(clause, limit);
      async function account(id: number | null) {
        if (!id) return id;
        const user = await User.get({ id });
        return { id: user?.id, username: user?.username };
      }
      const result = [];
      for (const invite of invites) {
        result.push({
          ...invite,
          status: invite.status === "claimed" ? "pending" : invite.status,
          claimedBy: await account(invite.claimedBy),
          createdBy: await account(invite.createdBy),
        });
      }
      return result;
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },
};

export { Invite };
