import { z } from "zod";
import { allowed, guide, resource, specOf, type Files } from "./contract.ts";
import { AppError } from "./storage.ts";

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

export async function adapt(files: Files, idea: string, problem: string) {
  const { createChatModel } = await import("../../resources/models.ts");
  const system = [await resource("SKILL.md"), (await guide()).prompt].join(
    "\n"
  );
  let text: string;
  try {
    const model = createChatModel({
      temperature: 0,
      thinking: false,
      maxRetries: 0,
      maxTokens: 8000,
    });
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
    text = String(reply.content);
  } catch (e) {
    const status = (e as { status?: number }).status;
    throw new AppError(
      "AI 未能完成适配" +
        (status ? "（HTTP " + status + "）" : "") +
        "，请检查平台模型设置或改用标准包导入。",
      503
    );
  }
  let result;
  try {
    const body = JSON.parse(
      text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)
    );
    if (typeof body?.error === "string" && body.error)
      throw new AppError(body.error.slice(0, 800), 422);
    result = changes.parse(body);
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError("AI 未返回有效的文件清单，请重试或使用开发指南。", 422);
  }
  const spec = specOf(result.manifest);
  for (const [name, content] of Object.entries(result.files)) {
    if (!allowed(name) || content.includes("[已隐藏]"))
      throw new AppError("无法安全替换 " + name + "，请删除敏感配置后重试。");
    files.set(name, Buffer.from(content));
  }
  files.set("coregenie.json", Buffer.from(JSON.stringify(spec, null, 2)));
  return { summary: result.summary, changed: Object.keys(result.files) };
}
