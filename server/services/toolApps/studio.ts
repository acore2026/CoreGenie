import { randomUUID } from "node:crypto";
import prisma from "../../utils/prisma/index.ts";
import { seedBuiltinSkills } from "../../agent-skills/seed.ts";
import { workspaceOwnerName } from "../../models/workspace/personal.ts";
import { MarketError } from "./index.ts";

const builderName = "工具应用构建助手";
const studioName = "个人工具创作";

export async function openPersonalToolStudio(userId: number | null) {
  await seedBuiltinSkills();
  const toolStudioOwnerKey = userId === null ? "single-user" : `user:${userId}`;
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${"tool-studio:" + toolStudioOwnerKey}, 0))`;
    const fields = {
      id: true,
      name: true,
      slug: true,
      accessMode: true,
      pinnedAgentId: true,
    } as const;
    const existing = await tx.workspaces.findUnique({
      where: { toolStudioOwnerKey },
      select: fields,
    });
    const user =
      userId === null
        ? null
        : await tx.users.findFirst({
            where: { id: userId, suspended: 0 },
            select: { id: true, username: true, displayName: true },
          });
    if (userId !== null && !user) throw new MarketError(403, "账号不可用。");
    const name = user
      ? `${workspaceOwnerName(user)}的${studioName}`
      : studioName;
    const builders = await tx.predefined_agents.findMany({
      where: {
        ...(existing?.pinnedAgentId
          ? { id: existing.pinnedAgentId }
          : { name: builderName }),
        enabled: true,
      },
      take: 2,
      select: { id: true },
    });
    if (builders.length !== 1)
      throw new MarketError(503, "工具应用构建助手暂不可用，请联系管理员。");
    if (existing) {
      if (
        userId !== null &&
        !(await tx.workspace_users.findFirst({
          where: { workspace_id: existing.id, user_id: userId },
        }))
      ) {
        await tx.workspace_users.create({
          data: { workspace_id: existing.id, user_id: userId },
        });
      }
      if (existing.name === studioName && existing.name !== name)
        return tx.workspaces.update({
          where: { id: existing.id },
          data: { name },
          select: fields,
        });
      return existing;
    }
    const workspace = await tx.workspaces.create({
      data: {
        name,
        slug: "tool-studio-" + randomUUID(),
        accessMode: "private",
        chatMode: "automatic",
        toolStudioOwnerKey,
        pinnedAgentId: builders[0].id,
        ...(userId === null
          ? {}
          : { workspace_users: { create: { user_id: userId } } }),
      },
      select: fields,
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
