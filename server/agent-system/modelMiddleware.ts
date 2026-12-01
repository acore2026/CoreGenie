type ModelMessage = {
  additional_kwargs?: Record<string, unknown>;
  response_metadata?: Record<string, unknown>;
  tool_calls?: unknown[];
  content?: unknown;
};
import { createMiddleware } from "langchain";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { contentText } from "./message.ts";

function reasoningText(message: ModelMessage) {
  return String(
    message?.additional_kwargs?.reasoning_content ||
      message?.response_metadata?.reasoning_content ||
      ""
  );
}

function isReasoningOnly(message: ModelMessage) {
  if (!message || message.tool_calls?.length) return false;
  return !contentText(message.content).trim() && reasoningText(message).trim();
}

/**
 * Some OpenAI-compatible reasoning models can consume their entire output
 * budget in `reasoning_content` and return an empty visible answer. Retry only
 * that model call with thinking disabled, before LangGraph commits the empty
 * message or executes any tools.
 */
function reasoningOnlyFallbackMiddleware(
  createFallbackModel: () => BaseChatModel
) {
  return createMiddleware({
    name: "ReasoningOnlyFallback",
    wrapModelCall: async (request, handler) => {
      const response = await handler(request);
      if (!isReasoningOnly(response)) return response;
      return handler({ ...request, model: createFallbackModel() });
    },
  });
}

export { isReasoningOnly, reasoningOnlyFallbackMiddleware, reasoningText };
