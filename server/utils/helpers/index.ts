import type { workspaces } from "@prisma/client";
import { LanceDb } from "../vectorDbProviders/lance/index.ts";
import { PGVector } from "../vectorDbProviders/pgvector/index.ts";
import { OpenAiLLM } from "../AiProviders/openAi/index.ts";
import { GenericOpenAiLLM } from "../AiProviders/genericOpenAi/index.ts";
import { getEmbeddingEngineSelection } from "./embeddingEngine.ts";

export { getEmbeddingEngineSelection };
export {
  maximumChunkLength,
  reportEmbeddingProgress,
  toChunks,
} from "./embeddingChunks.ts";
export type { Attachment } from "./chat/responses.ts";

export function getVectorDbClass(getExactly: string | null = null) {
  const selection = getExactly ?? process.env.VECTOR_DB ?? "lancedb";
  if (selection === "pgvector") return new PGVector();
  if (selection !== "lancedb")
    console.error(
      `Unsupported VECTOR_DB "${selection}". Falling back to LanceDB.`
    );
  return new LanceDb();
}

type ProviderChoice = { provider?: string | null; model?: string | null };
export function getLLMProviderClass({ provider }: ProviderChoice = {}) {
  if (provider === "openai") return OpenAiLLM;
  if (provider === "generic-openai") return GenericOpenAiLLM;
  return null;
}

export function getLLMProvider({ provider, model }: ProviderChoice = {}) {
  const name = provider ?? process.env.LLM_PROVIDER ?? "openai";
  const Provider = getLLMProviderClass({ provider: name });
  if (!Provider)
    throw new Error(
      `LLM provider "${name}" is unavailable. Configure OpenAI or Generic OpenAI.`
    );
  return new Provider(getEmbeddingEngineSelection(), model);
}

export function getBaseLLMProviderModel({ provider }: ProviderChoice = {}) {
  if (provider === "openai") return process.env.OPEN_MODEL_PREF;
  if (provider === "generic-openai")
    return process.env.GENERIC_OPEN_AI_MODEL_PREF;
  return null;
}

export async function resolveProviderConnector({
  workspace,
}: {
  workspace: Pick<workspaces, "chatProvider" | "chatModel">;
}) {
  return {
    connector: getLLMProvider({
      provider: workspace?.chatProvider || process.env.LLM_PROVIDER,
      model: workspace?.chatModel,
    }),
    routingMetadata: null,
    prefetchedContext: null,
  };
}
export function humanFileSize(bytes: number, si = false, dp = 1) {
  const thresh = si ? 1000 : 1024;

  if (Math.abs(bytes) < thresh) {
    return bytes + " B";
  }

  const units = si
    ? ["kB", "MB", "GB", "TB", "PB", "EB", "ZB", "YB"]
    : ["KiB", "MiB", "GiB", "TiB", "PiB", "EiB", "ZiB", "YiB"];
  let u = -1;
  const r = 10 ** dp;

  do {
    bytes /= thresh;
    ++u;
  } while (
    Math.round(Math.abs(bytes) * r) / r >= thresh &&
    u < units.length - 1
  );

  return bytes.toFixed(dp) + " " + units[u];
}

const THOUGHT_KEYWORDS = ["thought", "thinking", "think", "thought_chain"];
const THOUGHT_REGEX_COMPLETE = new RegExp(
  THOUGHT_KEYWORDS.map(
    (keyword) =>
      `<${keyword}\\s*(?:[^>]*?)?\\s*>[\\s\\S]*?<\\/${keyword}\\s*(?:[^>]*?)?>`
  ).join("|"),
  "gi"
);

export function stripThinkingFromText(text = "") {
  return text.replace(THOUGHT_REGEX_COMPLETE, "").trim();
}
