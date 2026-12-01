import type { Turn } from "./types.ts";
import { record } from "../message.ts";
interface StreamOptions {
  visibleNodes?: Set<string> | null;
  onTurnStart?: ((turn: Turn) => void | Promise<void>) | null;
}
import { contentText, isAssistantMessage } from "../message.ts";

async function consumeGraphStream(
  graphRun: AsyncIterable<unknown>,
  onToken: (token: string, turn: Turn) => void | Promise<void>,
  { visibleNodes = null, onTurnStart = null }: StreamOptions = {}
) {
  let finalState = null;
  let currentTurnKey: string | null = null;
  let turnNumber = 0;
  for await (const frame of graphRun) {
    if (!Array.isArray(frame)) continue;
    const [mode, data] = frame;
    if (mode === "values") {
      if (record(data)) finalState = data;
      continue;
    }
    if (mode !== "messages" || !Array.isArray(data)) continue;
    const [message, metadata = {}] = data;
    if (!isAssistantMessage(message)) continue;
    if (
      metadata.purpose === "context-compaction" ||
      metadata.tags?.includes("coregenie:context-compaction")
    )
      continue;
    if (
      visibleNodes &&
      !visibleNodes.has(metadata.langgraph_node || metadata.langgraphNode)
    )
      continue;
    const node = metadata.langgraph_node || metadata.langgraphNode || "model";
    const step = metadata.langgraph_step ?? metadata.langgraphStep;
    const turnKey: string =
      step !== undefined && step !== null
        ? `${node}:${step}`
        : message?.id
          ? `${node}:${message.id}`
          : currentTurnKey || `${node}:1`;
    if (turnKey !== currentTurnKey) {
      currentTurnKey = turnKey;
      turnNumber += 1;
      await onTurnStart?.({ turnId: `turn-${turnNumber}` });
    }
    const token = contentText(message?.content);
    if (token) await onToken(token, { turnId: `turn-${turnNumber}` });
  }
  return finalState;
}

export { consumeGraphStream };
