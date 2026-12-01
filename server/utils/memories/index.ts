import type { memories } from "@prisma/client";
import { errorMessage } from "../errors/message.ts";
type History = { prompt?: string }[];
type OnRecall = (event: {
  globalCount: number;
  workspaceCount: number;
  count: number;
}) => void;
/**
 * Memory Injection
 *
 * Used by chat handlers (streaming, sync, API) to enrich the system prompt with
 * the user's stored memories so the model has the user's context at every turn.
 *
 * Exports `promptWithMemories(opts)`. Given a base system prompt, it looks up
 * the user's global + workspace memories, reranks the workspace set against
 * the current prompt + recent history (only when there are more than
 * Memory.MAX_INJECTED_WORKSPACE_LIMIT to choose from), formats the selected memories as
 * a markdown section, and appends it to the system prompt. Returns the
 * original prompt unchanged when memories are disabled or the user has none.
 */
import { Memory } from "../../models/memory.ts";
import { SystemSettings } from "../../models/systemSettings.ts";

/**
 * Fetches and formats relevant memories for injection into the system prompt.
 * Returns global memories (up to 5) + top 5 workspace memories (reranked if >5 exist).
 * @param {number|null} userId
 * @param {number} workspaceId
 * @param {string} prompt - The current user message
 * @param {object[]} rawHistory - Recent chat history objects with .prompt field
 * @param {Function|null} onRecall - Optional observer for UI/audit traces
 * @returns {Promise<string>} Formatted memory section or empty string
 */
async function getMemoriesForPrompt(
  userId: number | null,
  workspaceId: number | null,
  prompt: string,
  rawHistory: History,
  onRecall: OnRecall | null = null
) {
  try {
    const enabled = await SystemSettings.memoriesEnabled();
    if (!enabled) return "";

    const [globalMemories, workspaceMemories] = await Promise.all([
      Memory.globalForUser(userId ?? null),
      Memory.forUserWorkspace(userId ?? null, workspaceId),
    ]);

    if (globalMemories.length === 0 && workspaceMemories.length === 0)
      return "";

    let selectedWorkspace = workspaceMemories;
    if (workspaceMemories.length > Memory.MAX_INJECTED_WORKSPACE_LIMIT) {
      const hasContext = prompt?.trim() || rawHistory?.length > 0;
      selectedWorkspace = hasContext
        ? await rerankMemories(workspaceMemories, prompt, rawHistory)
        : workspaceMemories.slice(0, Memory.MAX_INJECTED_WORKSPACE_LIMIT);
    }

    const injectedIds = [
      ...globalMemories.map((m) => m.id),
      ...selectedWorkspace.map((m) => m.id),
    ];
    Memory.updateLastUsed(injectedIds);
    if (typeof onRecall === "function")
      onRecall({
        globalCount: globalMemories.length,
        workspaceCount: selectedWorkspace.length,
        count: injectedIds.length,
      });

    return formatMemories(globalMemories, selectedWorkspace);
  } catch (error) {
    console.error("[Memory Injection] Error:", errorMessage(error));
    return "";
  }
}

/**
 * Reranks workspace memories against the current prompt + recent history.
 * Falls back to most recently created memories if reranker fails.
 * @param {object[]} memories
 * @param {string} prompt
 * @param {object[]} rawHistory
 * @returns {Promise<object[]>}
 */
async function rerankMemories(
  memories: memories[],
  prompt: string,
  rawHistory: History
) {
  try {
    const { NativeEmbeddingReranker } =
      await import("../EmbeddingRerankers/native/index.ts");
    const reranker = new NativeEmbeddingReranker();

    const recentMessages = (rawHistory || [])
      .slice(-3)
      .map((m) => m.prompt)
      .filter(Boolean)
      .join(" ");
    const query = `${prompt} ${recentMessages}`.trim();
    const documents = memories.map((m) => ({ text: m.content }));

    const reranked = await reranker.rerank(query, documents, {
      topK: Memory.MAX_INJECTED_WORKSPACE_LIMIT,
    });

    return reranked.map((r) => memories[r.rerank_corpus_id]);
  } catch (error) {
    console.error(
      "[Memory Injection] Reranker failed, falling back to recent:",
      errorMessage(error)
    );
    return memories.slice(0, Memory.MAX_INJECTED_WORKSPACE_LIMIT);
  }
}

/**
 * Formats global and workspace memories into a prompt section string.
 * @param {object[]} globalMemories
 * @param {object[]} workspaceMemories
 * @returns {string}
 */
function formatMemories(
  globalMemories: memories[],
  workspaceMemories: memories[]
) {
  const lines = [];
  for (const m of globalMemories) lines.push(`- ${m.content}`);
  for (const m of workspaceMemories) lines.push(`- ${m.content}`);
  if (lines.length === 0) return "";
  return `## Things I Remember About You\n${lines.join("\n")}`;
}

/**
 * Appends any relevant memories onto a base system prompt.
 * @param {Object} opts
 * @param {string} opts.systemPrompt - The base system prompt
 * @param {number|null} opts.userId
 * @param {number} opts.workspaceId
 * @param {string} [opts.prompt] - Current user message (used for reranking)
 * @param {object[]} [opts.rawHistory] - Recent chat history (used for reranking)
 * @param {Function|null} [opts.onRecall] - Optional observer for UI/audit traces
 * @returns {Promise<string>} The system prompt with memories appended (if any)
 */
async function promptWithMemories({
  systemPrompt,
  userId,
  workspaceId,
  prompt = "",
  rawHistory = [],
  onRecall = null,
}: {
  systemPrompt: string;
  userId: number | null;
  workspaceId: number | null;
  prompt?: string;
  rawHistory?: History;
  onRecall?: OnRecall | null;
}) {
  const memoriesContext = await getMemoriesForPrompt(
    userId,
    workspaceId,
    prompt,
    rawHistory,
    onRecall
  );
  return memoriesContext
    ? `${systemPrompt}\n\n${memoriesContext}`
    : systemPrompt;
}

export { promptWithMemories };
