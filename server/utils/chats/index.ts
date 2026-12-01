import { randomUUID as uuidv4 } from "node:crypto";
import { WorkspaceChats } from "../../models/workspaceChats.ts";
import { resetMemory } from "./commands/reset.ts";
import { convertToPromptHistory } from "../helpers/chat/responses.ts";
import { SlashCommandPresets } from "../../models/slashCommandsPresets.ts";
import { composeSystemPrompt } from "../systemPrompt.ts";

const VALID_COMMANDS = {
  "/reset": resetMemory,
};

async function grepCommand(
  message: string,
  _user: { id: number } | null = null
) {
  const globalPresets = await SlashCommandPresets.getGlobalPresets();
  const availableCommands = Object.keys(VALID_COMMANDS);

  // Check if the message starts with any built-in command
  for (let i = 0; i < availableCommands.length; i++) {
    const cmd = availableCommands[i];
    const re = new RegExp(`^(${cmd})`, "i");
    if (re.test(message)) {
      return cmd;
    }
  }

  // Replace all preset commands with their corresponding prompts
  // Allows multiple commands in one message
  let updatedMessage = message;
  for (const preset of globalPresets) {
    const regex = new RegExp(
      `(?:\\b\\s|^)(${preset.command})(?:\\b\\s|$)`,
      "g"
    );
    updatedMessage = updatedMessage.replace(regex, preset.prompt);
  }

  return updatedMessage;
}

/**
 * @description This function will do recursive replacement of all slash commands with their corresponding prompts.
 * @notice This function is used for API calls and is not user-scoped. THIS FUNCTION DOES NOT SUPPORT PRESET COMMANDS.
 * @returns {Promise<string>}
 */
async function grepAllSlashCommands(message: string) {
  const allPresets = await SlashCommandPresets.getGlobalPresets();

  // Replace all preset commands with their corresponding prompts
  // Allows multiple commands in one message
  let updatedMessage = message;
  for (const preset of allPresets) {
    const regex = new RegExp(
      `(?:\\b\\s|^)(${preset.command})(?:\\b\\s|$)`,
      "g"
    );
    updatedMessage = updatedMessage.replace(regex, preset.prompt);
  }

  return updatedMessage;
}

async function recentChatHistory({
  user = null,
  workspace,
  thread = null,
  messageLimit = 20,
  apiSessionId = null,
}: {
  user?: { id: number } | null;
  workspace: { id: number };
  thread?: { id: number } | null;
  messageLimit?: number;
  apiSessionId?: string | null;
}) {
  const rawHistory = (
    await WorkspaceChats.where(
      {
        workspaceId: workspace.id,
        thread_id: thread?.id || null,
        ...(thread?.id ? {} : { user_id: user?.id || null }),
        api_session_id: apiSessionId || null,
        include: true,
      },
      messageLimit,
      { id: "desc" }
    )
  ).reverse();
  return { rawHistory, chatHistory: convertToPromptHistory(rawHistory) };
}

/**
 * Returns the base prompt for the chat with memories appended (when enabled).
 * Also does variable substitution on the prompt if there are any defined variables.
 * @param {Object|null} workspace - the workspace object
 * @param {Object|null} user - the user object
 * @param {{prompt?: string, rawHistory?: object[], basePrompt?: string}} [opts] - prompt layers and memory reranking context
 * @returns {Promise<string>}
 */
async function chatPrompt(
  workspace: { id: number } | null,
  user: { id: number; systemPrompt?: string | null } | null = null,
  opts: {
    basePrompt?: string;
    prompt?: string;
    rawHistory?: { prompt?: string }[];
  } = {}
) {
  const { SystemSettings } = await import("../../models/systemSettings.ts");
  const { promptWithMemories } = await import("../memories/index.ts");
  const basePrompt = opts.basePrompt ?? SystemSettings.saneDefaultSystemPrompt;
  const systemPrompt = await composeSystemPrompt({
    basePrompt,
    user,
    workspace,
  });
  return promptWithMemories({
    systemPrompt,
    userId: user?.id ?? null,
    workspaceId: workspace?.id ?? null,
    prompt: opts.prompt ?? "",
    rawHistory: opts.rawHistory ?? [],
  });
}

// We use this util function to deduplicate sources from similarity searching
// if the document is already pinned.
// Eg: You pin a csv, if we RAG + full-text that you will get the same data
// points both in the full-text and possibly from RAG - result in bad results
// even if the LLM was not even going to hallucinate.
function sourceIdentifier(
  sourceDocument: { title?: string; published?: string } | null
) {
  if (!sourceDocument?.title || !sourceDocument?.published) return uuidv4();
  return `title:${sourceDocument.title}-timestamp:${sourceDocument.published}`;
}

export {
  sourceIdentifier,
  recentChatHistory,
  chatPrompt,
  grepCommand,
  grepAllSlashCommands,
  VALID_COMMANDS,
};
