import { randomUUID } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs/promises";
import http from "node:http";
import { z } from "zod";
import { AppError } from "./storage.ts";

const request = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["system", "user", "assistant"]),
        content: z.string(),
      })
    )
    .min(1)
    .max(100),
  temperature: z.number().min(0).max(2).nullish(),
  max_tokens: z.number().int().positive().nullish(),
  max_completion_tokens: z.number().int().positive().nullish(),
  stream: z.literal(false).nullish(),
  response_format: z
    .object({ type: z.enum(["text", "json_object"]) })
    .nullish(),
  tools: z.never().optional(),
});
const usage = new Map<string, number>();
let windowEnd = 0;
function account(build: string) {
  if (Date.now() >= windowEnd) {
    usage.clear();
    windowEnd = Date.now() + 60000;
  }
  const count = usage.get(build) ?? 0;
  if (count >= 60)
    throw new AppError("应用调用模型过于频繁，请稍后再试。", 429);
  usage.set(build, count + 1);
}

function platformModel() {
  const name =
    process.env.APPS_LLM_MODEL ||
    (process.env.LLM_PROVIDER === "generic-openai"
      ? process.env.GENERIC_OPEN_AI_MODEL_PREF
      : process.env.OPEN_MODEL_PREF);
  if (!name) throw new AppError("尚未配置平台模型，请联系管理员。", 503);
  return name;
}

// Only validated chat parameters cross the boundary. The application cannot
// choose the upstream provider, credentials, HTTP headers or model.
export async function complete(
  build: string,
  body: unknown,
  model = platformModel()
) {
  const parsed = request.safeParse(body);
  if (!parsed.success)
    throw new AppError(
      "请使用非流式文本对话，messages 只支持 system、user 和 assistant 文本。"
    );
  const input = parsed.data;
  if (input.messages.reduce((n, m) => n + m.content.length, 0) > 64000)
    throw new AppError("对话内容超过 64000 字符，请缩短后再试。", 413);
  account(build);
  try {
    const { createChatModel } = await import("../../resources/models.ts");
    const client = createChatModel({
      model,
      temperature: input.temperature,
      thinking: false,
      maxRetries: 0,
      maxTokens: Math.min(
        input.max_completion_tokens ?? input.max_tokens ?? 4096,
        8192
      ),
    });
    const answer = await client.invoke(input.messages, {
      signal: AbortSignal.timeout(35000),
      ...(input.response_format && { response_format: input.response_format }),
    });
    if (typeof answer.content !== "string" || !answer.content) throw Error();
    const tokens = answer.usage_metadata;
    return {
      id: "chatcmpl-" + randomUUID(),
      object: "chat.completion",
      created: Math.floor(Date.now() / 1000),
      model,
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: answer.content },
          finish_reason:
            answer.response_metadata?.finish_reason === "length"
              ? "length"
              : "stop",
        },
      ],
      ...(tokens && {
        usage: {
          prompt_tokens: tokens.input_tokens,
          completion_tokens: tokens.output_tokens,
          total_tokens: tokens.total_tokens,
        },
      }),
    };
  } catch {
    throw new AppError(
      "平台模型未返回文本，请稍后重试或联系管理员检查模型配置。",
      502
    );
  }
}

export async function openModelSocket(build: string, directory: string) {
  const model = platformModel();
  const token = randomUUID();
  const name = ".cg-model-" + randomUUID();
  const server = http.createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Connection", "close");
    try {
      if (req.headers.authorization !== "Bearer " + token)
        throw new AppError("模型调用凭据无效。", 401);
      if (req.method !== "POST" || req.url !== "/v1/chat/completions")
        throw new AppError("仅支持 POST /v1/chat/completions。", 404);
      const size = Number(req.headers["content-length"]);
      if (!Number.isSafeInteger(size) || size < 1 || size > 1024 * 1024)
        throw new AppError("请提供请求长度，单次模型请求不超过 1 MB。", 413);
      const bytes: Buffer[] = [];
      for await (const chunk of req) bytes.push(chunk);
      const result = await complete(
        build,
        JSON.parse(Buffer.concat(bytes).toString()),
        model
      );
      res.end(JSON.stringify(result));
    } catch (e) {
      const error =
        e instanceof AppError ? e : new AppError("模型请求格式无效。");
      res.statusCode = error.status;
      res.end(
        JSON.stringify({
          error: { message: error.message, type: "invalid_request_error" },
        })
      );
    }
  });
  // The bind-mounted build path exceeds Linux's Unix socket path limit.
  const dir = await fs.open(directory, "r");
  const socket = "/proc/self/fd/" + dir.fd + "/" + name;
  async function close() {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await dir.close();
  }
  try {
    server.listen(socket);
    await once(server, "listening");
    await fs.chmod(socket, 0o666);
    return { settings: { name, token, model }, close };
  } catch {
    await close();
    throw new AppError("无法连接应用模型服务，请联系管理员检查沙箱目录。", 503);
  }
}
