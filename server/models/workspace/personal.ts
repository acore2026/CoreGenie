import { randomUUID } from "node:crypto";
import type { users } from "@prisma/client";
import prisma from "../../utils/prisma/index.ts";

export function workspaceOwnerName(
  user: Pick<users, "id" | "displayName" | "username">
) {
  const name =
    user.displayName?.trim() || user.username?.trim() || `用户${user.id}`;
  return Array.from(name).slice(0, 120).join("");
}

export async function ensurePersonalWorkspace(userId: number) {
  const where = { personalWorkspaceOwnerId: userId };
  const select = {
    id: true,
    name: true,
    slug: true,
    accessMode: true,
  } as const;
  const existing = await prisma.workspaces.findUnique({ where, select });
  if (existing) return existing;

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${"personal-workspace:" + userId}, 0))`;
    const current = await tx.workspaces.findUnique({ where, select });
    if (current) return current;
    const user = await tx.users.findFirst({
      where: { id: userId, suspended: 0 },
      select: { id: true, displayName: true, username: true },
    });
    if (!user) return null;
    const workspace = await tx.workspaces.create({
      data: {
        name: `${workspaceOwnerName(user)}的个人工作区`,
        slug: "personal-" + randomUUID(),
        accessMode: "private",
        chatMode: "automatic",
        personalWorkspaceOwnerId: userId,
        workspace_users: { create: { user_id: userId } },
      },
      select,
    });
    await tx.event_logs.create({
      data: {
        event: "workspace_created",
        userId,
        metadata: JSON.stringify({
          workspaceId: workspace.id,
          workspaceName: workspace.name,
        }),
      },
    });
    return workspace;
  });
}
