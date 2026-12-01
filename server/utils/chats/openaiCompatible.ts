import type { Response } from "express";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import {
  messageDelta,
  type AgentSubmission,
} from "../../agent-system/submission.ts";

import { runAgentToCompletion } from "../../agent-system/service.js";

type ChatOptions = Pick<
  AgentSubmission,
  "workspace" | "attachments" | "prompt"
> & {
  history: ChatCompletionMessageParam[];
  systemPrompt?: ChatCompletionMessageParam["content"];
  temperature?: number;
};

function formatJSON(
  chat: { id: string; textResponse: string },
  {
    chunked = false,
    model,
    finish_reason = null,
  }: { chunked?: boolean; model: string; finish_reason?: "stop" | null }
) {
  return {
    id: chat.id,
    object: chunked ? "chat.completion.chunk" : "chat.completion",
    created: Math.floor(Date.now() / 1_000),
    model,
    choices: [
      {
        index: 0,
        [chunked ? "delta" : "message"]: {
          role: "assistant",
          content: chat.textResponse,
        },
        logprobs: null,
        finish_reason,
      },
    ],
    usage: {},
  };
}

function runOptions({
  workspace,
  systemPrompt,
  history,
  prompt,
  attachments,
  temperature,
}: ChatOptions) {
  return {
    workspace,
    source: "openai-api",
    mode: workspace?.chatMode,
    prompt,
    attachments,
    configuration: {
      history,
      systemPrompt,
      temperature,
      persistChat: true,
      include: true,
      autoTitle: false,
    },
  };
}

async function chatSync(options: ChatOptions) {
  const result = await runAgentToCompletion(runOptions(options));
  return formatJSON(
    { id: result.run.id, textResponse: result.textResponse },
    { model: options.workspace.slug, finish_reason: "stop" }
  );
}

async function streamChat(options: ChatOptions & { response: Response }) {
  const { workspace, response } = options;
  const result = await runAgentToCompletion(runOptions(options), {
    onEvent: async (event) => {
      const delta = messageDelta(event);
      if (delta === null) return;
      const chunk = formatJSON(
        { id: event.runId, textResponse: delta },
        { chunked: true, model: workspace.slug }
      );
      response.write(`data: ${JSON.stringify(chunk)}\n\n`);
    },
  });
  const finalChunk = formatJSON(
    { id: result.run.id, textResponse: "" },
    { chunked: true, model: workspace.slug, finish_reason: "stop" }
  );
  response.write(`data: ${JSON.stringify(finalChunk)}\n\n`);
  response.write("data: [DONE]\n\n");
}

export const OpenAICompatibleChat = { chatSync, streamChat };
