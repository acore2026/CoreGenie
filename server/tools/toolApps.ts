import { z } from "zod";
import prisma from "../utils/prisma/index.ts";
import { SystemSettings } from "../models/systemSettings.ts";
import { defineTool } from "./definition.ts";
import type { AgentToolContext } from "./context.ts";
import { previewTool, publishTool } from "../services/toolApps/index.ts";

async function actor(ctx: AgentToolContext) {
  if (!(await SystemSettings.isMultiUserMode())) return null;
  const id = ctx.user?.id ?? ctx.run.user_id;
  if (!id) throw new Error("An authenticated workspace author is required");
  return prisma.users.findFirstOrThrow({
    where: { id, suspended: 0 },
    select: { id: true, role: true },
  });
}
export const preview = defineTool({
  id: "tool_app.preview",
  name: "tool_app_preview",
  description:
    "Build the given workspace tool-apps/<name> directory, execute package cases, and return its private preview URL and tested build digest.",
  schema: z.object({ directory: z.string() }),
  idempotency: "safe",
  async execute({ directory }, ctx) {
    const data = await previewTool(
      ctx.workspace.id,
      directory,
      await actor(ctx)
    );
    return {
      ok: true,
      code: "PREVIEW_READY",
      summary: "预览已就绪：" + data.url,
      data,
    };
  },
});
export const publish = defineTool({
  id: "tool_app.publish",
  name: "tool_app_publish",
  description:
    "Publish the exact tested preview for everyone. Use only when the user explicitly requests publication or updating the market listing.",
  schema: z.object({
    toolId: z.string().uuid(),
    build: z.string().regex(/^[a-f0-9]{64}$/),
  }),
  idempotency: "keyed",
  async execute({ toolId, build }, ctx) {
    const data = await publishTool(
      toolId,
      build,
      await actor(ctx),
      ctx.workspace.id
    );
    return {
      ok: true,
      code: "PUBLISHED",
      summary: "已发布：" + data.url,
      data,
    };
  },
});
