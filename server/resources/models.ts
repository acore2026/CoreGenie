import type { workspaces } from "@prisma/client";
type ModelContext = Partial<
  Pick<
    workspaces,
    "agentProvider" | "chatProvider" | "chatModel" | "agentModel" | "openAiTemp"
  >
>;
interface ModelOptions {
  workspace?: ModelContext | null;
  model?: string | null;
  temperature?: number | null;
  maxTokens?: number | null;
  maxRetries?: number;
  thinking?: boolean;
}
import { ChatOpenAI } from "@langchain/openai";
import { CompatibleChatCompletions } from "./compatibleChatCompletions.ts";
import { toValidNumber } from "../utils/http/index.ts";
import { GenericOpenAiLLM } from "../utils/AiProviders/genericOpenAi/index.ts";

const SUPPORTED_LLM_PROVIDERS = new Set(["openai", "generic-openai"]);

function selectedProvider(workspace: ModelContext | null = null) {
  const requested = workspace?.agentProvider || workspace?.chatProvider;
  const provider = requested || process.env.LLM_PROVIDER || "openai";
  if (SUPPORTED_LLM_PROVIDERS.has(provider)) return provider;
  throw new Error(
    `LLM provider "${provider}" is unavailable. Configure OpenAI or Generic OpenAI.`
  );
}

function createChatModel({
  workspace = null,
  model = null,
  temperature = null,
  maxTokens = null,
  maxRetries = 2,
  thinking = true,
}: ModelOptions = {}) {
  const provider = selectedProvider(workspace);
  const common = {
    model:
      model ||
      workspace?.agentModel ||
      workspace?.chatModel ||
      (provider === "openai"
        ? process.env.OPEN_MODEL_PREF
        : process.env.GENERIC_OPEN_AI_MODEL_PREF) ||
      undefined,
    temperature:
      temperature ??
      workspace?.openAiTemp ??
      toValidNumber(process.env.OPEN_AI_TEMPERATURE, 0.7) ??
      undefined,
    ...(maxTokens ? { maxTokens: Number(maxTokens) } : {}),
    maxRetries,
  };

  if (provider === "openai") {
    return new ChatOpenAI({
      ...common,
      apiKey: process.env.OPEN_AI_KEY,
    });
  }

  const compatibleOptions = {
    ...common,
    apiKey: process.env.GENERIC_OPEN_AI_API_KEY || "not-required",
    maxTokens:
      Number(maxTokens) ||
      (toValidNumber(process.env.GENERIC_OPEN_AI_MAX_TOKENS, 1024) ?? 1024),
    ...(thinking === false
      ? {
          modelKwargs: /^glm-5\.3(?:-flashx?)?$/i.test(common.model || "")
            ? { thinking: { type: "enabled" }, reasoning_effort: "low" }
            : { thinking: { type: "disabled" } },
        }
      : {}),
    configuration: {
      baseURL: process.env.GENERIC_OPEN_AI_BASE_PATH,
      defaultHeaders: GenericOpenAiLLM.parseCustomHeaders(),
    },
  };
  return new ChatOpenAI({
    ...compatibleOptions,
    completions: new CompatibleChatCompletions(compatibleOptions),
  });
}

// Explicit opt-in for short auxiliary calls; normal Agent calls keep their model.
async function createLightweightChatModel(options: ModelOptions = {}) {
  const { SystemSettings } = await import("../models/systemSettings.ts");
  const [provider, model] = await Promise.all([
    SystemSettings.getValueOrFallback(
      { label: "lightweight_model_provider" },
      ""
    ),
    SystemSettings.getValueOrFallback({ label: "lightweight_model_name" }, ""),
  ]);
  const configured =
    provider !== null &&
    SUPPORTED_LLM_PROVIDERS.has(provider) &&
    model !== null &&
    model.trim().length > 0;
  return createChatModel({
    ...options,
    ...(configured
      ? {
          workspace: {
            ...options.workspace,
            agentProvider: provider,
            chatProvider: provider,
          },
          model: model.trim(),
        }
      : {}),
    thinking: false,
    temperature: 0,
  });
}

export {
  SUPPORTED_LLM_PROVIDERS,
  selectedProvider,
  createChatModel,
  createLightweightChatModel,
};
