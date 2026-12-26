import { z } from "zod";
import { defineTool } from "./definition.ts";
import { AppError } from "../services/apps/storage.ts";
import { previewWorkspace } from "../services/apps/debug.ts";
import { SystemSettings } from "../models/systemSettings.ts";

export const previewApp = defineTool({
  id: "app.preview",
  name: "app_preview",
  description:
    "检查当前应用调试工作区的 apps/project 副本，在沙箱运行契约测试。返回测试日志、私有预览和用户确认发布的链接。",
  schema: z.object({}),
  activity: "正在检查项目并生成私有预览",
  idempotency: "none",
  async execute(_args, ctx) {
    const owner = (await SystemSettings.isMultiUserMode())
      ? (ctx.user?.id ?? ctx.run.user_id)
      : 0;
    if (owner == null) throw new Error("请登录后再试。");
    try {
      const data = await previewWorkspace(ctx.workspace.id, owner);
      return {
        ok: !!data.previewUrl,
        code: data.previewUrl ? "PREVIEW_READY" : "TEST_FAILED",
        summary:
          data.error ||
          "测试通过，预览 " + data.previewUrl + "，确认发布 " + data.reviewUrl,
        data,
      };
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      return { ok: false, code: "PROJECT_UNAVAILABLE", summary: e.message };
    }
  },
});
