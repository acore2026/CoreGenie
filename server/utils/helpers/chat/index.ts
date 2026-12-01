import { safeJsonParse } from "../../http/index.ts";
import { sourceIdentifier } from "../../chats/index.ts";
import { TokenManager } from "../tiktoken.ts";
import { convertToPromptHistory } from "./responses.ts";
import type { Attachment } from "./responses.ts";

export type ChatRecord = NonNullable<
  Parameters<typeof convertToPromptHistory>[0]
>[number];
export interface Embedder {
  embedTextInput(input: string | string[]): Promise<number[]>;
  embedChunks(input: string[]): Promise<number[][] | null>;
}
export function contextSection(texts: string[] = []) {
  if (!texts.length) return "";
  return (
    "\nContext:\n" +
    texts
      .map((text, i) => `[CONTEXT ${i}]:\n${text}\n[END CONTEXT ${i}]\n\n`)
      .join("")
  );
}
interface PromptMessage {
  role: string;
  content: unknown;
}
interface ModelBudget {
  model: string;
  promptWindowLimit(): number;
  limits: { user: number; system: number; history: number };
}
export interface PromptOptions {
  systemPrompt?: string;
  userPrompt?: string;
  contextTexts?: string[];
  chatHistory?: {
    role: "user" | "assistant" | "system";
    content: string;
    attachments?: Attachment[];
  }[];
  attachments?: Attachment[];
}

function cannonball({
  input = "",
  targetTokenSize = 0,
  tiktokenInstance = null,
  ellipsesStr = null,
}: {
  input?: string;
  targetTokenSize?: number;
  tiktokenInstance?: TokenManager | null;
  ellipsesStr?: string | null;
}) {
  if (!input || !targetTokenSize) return input;
  const tokenManager = tiktokenInstance || new TokenManager();
  const truncText = ellipsesStr || "\n\n--prompt truncated for brevity--\n\n";
  const initialInputSize = tokenManager.countFromString(input);
  if (initialInputSize < targetTokenSize) return input;

  // if the delta is the token difference between where our prompt is in size
  // and where we ideally need to land.
  const delta = initialInputSize - targetTokenSize;
  const tokenChunks = tokenManager.tokensFromString(input);
  const middleIdx = Math.floor(tokenChunks.length / 2);

  // middle truncate the text going left and right of midpoint
  const leftChunks = tokenChunks.slice(0, middleIdx - Math.round(delta / 2));
  const rightChunks = tokenChunks.slice(middleIdx + Math.round(delta / 2));
  const truncatedText =
    tokenManager.bytesFromTokens(leftChunks) +
    truncText +
    tokenManager.bytesFromTokens(rightChunks);

  console.log(
    `Cannonball results ${initialInputSize} -> ${tokenManager.countFromString(
      truncatedText
    )} tokens.`
  );
  return truncatedText;
}

function compressHistory(
  raw: ChatRecord[],
  budget: number,
  manager: TokenManager
) {
  const result: ReturnType<typeof convertToPromptHistory> = [];
  let tokens = 0;
  for (let i = 0; i < raw.length; i++) {
    const [user, assistant] = convertToPromptHistory([raw[raw.length - 1 - i]]);
    if (!user || !assistant) continue;
    const userSize = manager.countFromString(user.content);
    const replySize = manager.countFromString(assistant.content);
    if (tokens + userSize + replySize < budget) {
      result.unshift(user, assistant);
      tokens += userSize + replySize;
      continue;
    }
    if (i > 2) break;
    const target = Math.floor(budget / 2.2);
    if (userSize > target)
      user.content = cannonball({
        input: user.content,
        targetTokenSize: target,
        tiktokenInstance: manager,
      });
    if (replySize > target)
      assistant.content = cannonball({
        input: assistant.content,
        targetTokenSize: target,
        tiktokenInstance: manager,
      });
    const size = manager.statsFrom([user, assistant]);
    if (tokens + size <= budget) {
      result.unshift(user, assistant);
      tokens += size;
    }
  }
  return result;
}

export async function messageArrayCompressor<T extends PromptMessage>(
  llm: ModelBudget,
  messages: T[] = [],
  rawHistory: ChatRecord[] = []
) {
  const manager = new TokenManager(llm.model);
  const window = llm.promptWindowLimit();
  if (manager.statsFrom(messages) + 600 < window || messages.length < 2)
    return messages;
  const system = messages[0];
  const user = messages[messages.length - 1];
  const trim = (text: string, budget: number) =>
    cannonball({
      input: text,
      targetTokenSize: budget,
      tiktokenInstance: manager,
    });
  if (
    typeof user.content === "string" &&
    manager.countFromString(user.content) > llm.limits.user
  )
    return [
      { role: "user" as const, content: trim(user.content, window * 0.8) },
    ];
  let instructions = system;
  if (
    typeof system.content === "string" &&
    manager.countFromString(system.content) >= llm.limits.system
  ) {
    const [prompt, context = ""] = system.content.split("Context:");
    const trimmedContext = trim(context, llm.limits.system * 0.75);
    instructions = {
      ...system,
      content:
        trim(prompt, llm.limits.system * 0.25) +
        (trimmedContext ? `\nContext: ${trimmedContext}` : ""),
    };
  }
  return [
    instructions,
    ...compressHistory(rawHistory, llm.limits.history, manager),
    user,
  ];
}

interface Source {
  id?: string | number;
  title?: string;
  published?: string;
  text: string;
  score?: unknown;
}
function isSearchSource(value: unknown): value is Source {
  return (
    !!value &&
    typeof value === "object" &&
    Object.hasOwn(value, "score") &&
    "text" in value &&
    typeof value.text === "string"
  );
}

export function fillSourceWindow({
  nDocs = 4,
  searchResults = [],
  history = [],
  filterIdentifiers = [],
}: {
  nDocs?: number;
  searchResults?: Source[];
  history?: Pick<ChatRecord, "response">[];
  filterIdentifiers?: string[];
} = {}) {
  const sources = [...searchResults];
  const seen = new Set(sources.map((source) => source.id));
  for (let i = history.length - 1; i >= 0 && sources.length < nDocs; i--) {
    const saved = safeJsonParse(history[i].response);
    if (
      !saved ||
      typeof saved !== "object" ||
      !("sources" in saved) ||
      !Array.isArray(saved.sources)
    )
      continue;
    for (const source of saved.sources) {
      if (
        !isSearchSource(source) ||
        seen.has(source.id) ||
        filterIdentifiers.includes(sourceIdentifier(source))
      )
        continue;
      sources.push(source);
      seen.add(source.id);
      if (sources.length >= nDocs) break;
    }
  }
  return { sources, contextTexts: sources.map((source) => source.text) };
}
