import type { Response } from "express";
import type { PromptOptions, ChatRecord } from "./index.ts";
import { writeResponseChunk } from "./responses.ts";

export interface WorkspaceChatInput {
  response: Response;
  prompt: PromptOptions;
  history: ChatRecord[];
  temperature: number;
  frame: { uuid: string; sources: unknown[] };
}

interface ChatConnector<Message, Stream extends { metrics?: unknown }> {
  streamingEnabled(): boolean;
  compressMessages(
    input: PromptOptions,
    history: ChatRecord[]
  ): Promise<Message[]>;
  getChatCompletion(
    messages: Message[],
    options: { temperature: number }
  ): Promise<{ textResponse: string | null; metrics: unknown } | null>;
  streamGetChatCompletion(
    messages: Message[],
    options: { temperature: number }
  ): Promise<Stream>;
  handleStream(
    response: Response,
    stream: Stream,
    frame: { uuid: string; sources: unknown[] }
  ): Promise<string>;
}

export async function completeWorkspaceChat<
  Message,
  Stream extends { metrics?: unknown },
>(
  connector: ChatConnector<Message, Stream>,
  { prompt, history, temperature, response, frame }: WorkspaceChatInput
) {
  const options = { temperature };
  const messages = await connector.compressMessages(prompt, history);
  if (connector.streamingEnabled()) {
    const stream = await connector.streamGetChatCompletion(messages, options);
    const text = await connector.handleStream(response, stream, frame);
    return { text, metrics: stream.metrics };
  }
  const result = await connector.getChatCompletion(messages, options);
  const text = result?.textResponse ?? "";
  const metrics = result?.metrics ?? {};
  writeResponseChunk(response, {
    ...frame,
    type: "textResponseChunk",
    textResponse: text,
    close: true,
    error: false,
    metrics,
  });
  return { text, metrics };
}
