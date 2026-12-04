import { randomUUID } from "node:crypto";
import prisma from "../../utils/prisma/index.ts";
import { seedBuiltinSkills } from "../../agent-skills/seed.ts";
import { MarketError } from "./index.ts";

const builderName = "工具应用构建助手";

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
      return existing;
    }
    const workspace = await tx.workspaces.create({
      data: {
        name: "个人工具创作",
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
