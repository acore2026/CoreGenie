import { z } from "zod";
import { allowed, guide, resource, specOf, type Files } from "./contract.ts";
import { AppError } from "./storage.ts";
import { modelFailure, redact, type Progress } from "./diagnostics.ts";

const changes = z.object({
  manifest: z.unknown(),
  files: z.record(z.string(), z.string()).default({}),
  summary: z.string().max(1500).default(""),
});

function context(files: Files) {
  const source: Record<string, string> = Object.create(null);
  let remaining = 48000;
  const rank = (name: string) =>
    /^(start\.bat|requirements.txt|coregenie.json|main.py|app.py|static\/index.html)$/.test(
      name
    )
      ? 0
      : 1;
  for (const name of [...files.keys()].sort((a, b) => rank(a) - rank(b))) {
    if (!remaining) break;
    if (
      !/\.(bat|py|html?|css|js|tsx?|jsx|vue|txt|json)$/i.test(name) ||
      /(?:secret|token|password|credential|config\.local|lock\.json)/i.test(
        name
      )
    )
      continue;
    const text = files
      .get(name)!
      .toString()
      .slice(0, Math.min(12000, remaining));
    source[name] = text.replace(
      /(password|api[_-]?key|secret|token)\s*[:=]\s*(?!\s*(?:os\.(?:getenv|environ)|process\.env))[^\n]+/gi,
      "$1=[已隐藏]"
    );
    remaining -= text.length;
  }
  return { paths: [...files.keys()].slice(0, 400), source };
}

export async function adapt(
  files: Files,
  idea: string,
  problem: string,
  progress?: Progress
) {
  const { createChatModel } = await import("../../resources/models.ts");
  const system = await Promise.all([resource("SKILL.md"), guide()])
    .then(([skill, doc]) => skill + "\n" + doc.prompt)
    .catch(() => {
      throw new AppError(
        "无法加载应用适配规范，请管理员检查应用中心的两个 Skill 是否已安装。",
        503
      );
    });
  let text: string;
  let configured = false;
  try {
    if (
      process.env.LLM_PROVIDER === "generic-openai" &&
      (!process.env.GENERIC_OPEN_AI_BASE_PATH ||
        !process.env.GENERIC_OPEN_AI_MODEL_PREF)
    )
      throw new Error("Missing model settings");
    const model = createChatModel({
      temperature: 0,
      thinking: false,
      maxRetries: 0,
      maxTokens: 8000,
    });
    configured = true;
    progress?.(
      problem ? "repair" : "model",
      problem
        ? "模型正在根据上次错误修复项目。"
        : "已加载适配规范，正在调用平台模型。"
    );
    const reply = await model.invoke(
      [
        { role: "system", content: system },
        {
          role: "user",
          content: JSON.stringify({ idea, problem, ...context(files) }),
        },
      ],
      { signal: AbortSignal.timeout(120000) }
    );
    if (reply.response_metadata?.finish_reason === "length")
      throw new AppError(
        "模型输出超过长度限制，未能生成完整文件。请精简项目或在对话中分步修改。",
        422
      );
    text = String(reply.content);
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw modelFailure(e, configured);
  }
  let result;
  try {
    const body = JSON.parse(
      text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)
    );
    if (typeof body?.error === "string" && body.error)
      throw new AppError(redact(body.error.slice(0, 800)), 422);
    result = changes.parse(body);
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError("AI 未返回有效的文件清单，请重试或使用开发指南。", 422);
  }
  const spec = specOf(result.manifest);
  const edits = Object.entries(result.files);
  for (const [name, content] of edits) {
    if (!allowed(name) || content.includes("[已隐藏]"))
      throw new AppError("无法安全替换 " + name + "，请删除敏感配置后重试。");
  }
  for (const [name, content] of edits) files.set(name, Buffer.from(content));
  files.set("coregenie.json", Buffer.from(JSON.stringify(spec, null, 2)));
  return {
    summary: redact(result.summary),
    changed: Object.keys(result.files),
  };
}
