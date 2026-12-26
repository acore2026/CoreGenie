import fs from "node:fs/promises";
import path from "node:path";
import { seedBuiltinSkills } from "../../agent-skills/seed.ts";
import db from "../../utils/prisma/index.ts";
import { workspaceFilesystemRoot } from "../../utils/workspaceAgentInstructions.ts";
import { readWorkspacePackage } from "../toolApps/build.ts";
import { archive, readProject } from "./contract.ts";
import {
  draftPath,
  type ImportJob,
  readImport,
  startImport,
} from "./imports.ts";
import { store } from "./prepare.ts";
import { AppError } from "./storage.ts";

const project = "apps/project";
function zip(buffer: Buffer) {
  return {
    buffer,
    size: buffer.length,
    originalname: "project.zip",
  } as Express.Multer.File;
}

export async function debugWorkspace(
  job: ImportJob,
  preview: () => Promise<Buffer>
) {
  if (!job.debug || job.status === "running")
    throw new AppError("没有可调试的项目副本。");
  const slug =
    job.workspace ||
    "app-debug-" + job.id + (job.target ? "-" + job.target : "");
  const url = "/workspace/" + slug;
  await seedBuiltinSkills();
  const agent = await db.predefined_agents.findFirst({
    where: { name: "应用调试助手", enabled: true },
  });
  if (!agent)
    throw new AppError(
      "应用调试助手未启用，请管理员检查 Agent 配置同步。",
      503
    );
  const existing = await db.workspaces.findUnique({ where: { slug } });
  if (existing) {
    if (
      existing.pinnedAgentId !== agent.id ||
      (job.owner &&
        !(await db.workspace_users.findFirst({
          where: { workspace_id: existing.id, user_id: job.owner },
        })))
    )
      throw new AppError("你无法访问这个调试工作区。", 403);
    return { url };
  }
  if (job.workspace) throw new AppError("调试工作区已删除，请重新导入。", 404);
  const files = readProject(
    zip(await (job.preview ? preview() : fs.readFile(draftPath(job.id))))
  );
  const log = [
    "导入编号 " + job.id,
    ...job.steps.map((s) => [s.stage, s.state, s.detail].join(" · ")),
  ].join("\n");
  let created: string | undefined;
  try {
    await db.$transaction(
      async (tx) => {
        const workspace = await tx.workspaces.create({
          data: {
            name: "应用调试 · " + (job.target || job.id.slice(0, 8)),
            slug,
            accessMode: "private",
            chatMode: "automatic",
            pinnedAgentId: agent.id,
            ...(job.owner
              ? { workspace_users: { create: { user_id: job.owner } } }
              : {}),
          },
        });
        const dir = workspaceFilesystemRoot(workspace.id)!;
        await fs.mkdir(path.dirname(dir), { recursive: true });
        await fs.mkdir(dir);
        created = dir;
        await store(dir, "diagnostics.txt", Buffer.from(log));
        for (const [name, bytes] of files)
          await store(path.join(dir, project), name, bytes);
        await tx.event_logs.create({
          data: {
            event: "workspace_created",
            userId: job.owner || null,
            metadata: JSON.stringify({
              workspaceId: workspace.id,
              workspaceName: workspace.name,
            }),
          },
        });
      },
      { timeout: 60000 }
    );
  } catch (e) {
    if (created) await fs.rm(created, { recursive: true, force: true });
    throw e;
  }
  return { url };
}

export async function previewWorkspace(workspaceId: number, owner: number) {
  const workspace = await db.workspaces.findFirst({
    where: {
      id: workspaceId,
      ...(owner ? { workspace_users: { some: { user_id: owner } } } : {}),
    },
  });
  const match = workspace?.slug.match(
    /^app-debug-[a-f0-9-]{36}(?:-([a-z0-9-]+))?$/
  );
  if (!workspace || !match)
    throw new AppError("请从应用中心的导入记录进入调试工作区。");
  const files = await readWorkspacePackage(workspaceId, project, {
    file: 256 * 1024 * 1024,
    total: 256 * 1024 * 1024,
    count: 5000,
  }).catch(() => {
    throw new AppError(
      "无法读取 apps/project。请检查目录、链接和文件大小，项目最多 5000 个文件、256 MB，目录最多 20 层。"
    );
  });
  const { id, task } = await startImport(
    owner,
    zip(archive(files)),
    {},
    match[1],
    workspace.slug
  );
  await task;
  const result = await readImport(id, owner);
  return {
    reviewUrl: "/apps?import=" + id,
    previewUrl: result.preview?.url,
    error: result.error,
    steps: result.steps,
  };
}
