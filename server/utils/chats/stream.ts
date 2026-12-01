import { randomUUID as uuidv4 } from "node:crypto";
import type { Response } from "express";
import type { workspaces, workspace_threads } from "@prisma/client";
import type { Attachment } from "../helpers/chat/responses.ts";
import { fillSourceWindow } from "../helpers/chat/index.ts";
import { errorMessage } from "../errors/message.ts";
import { DocumentManager } from "../DocumentManager/index.ts";
import { WorkspaceChats } from "../../models/workspaceChats.ts";
import { WorkspaceParsedFiles } from "../../models/workspaceParsedFiles.ts";
import {
  getVectorDbClass,
  resolveProviderConnector,
} from "../helpers/index.ts";
import { writeResponseChunk } from "../helpers/chat/responses.ts";
import { retrieveSharedVectorContext } from "../../tools/rag.ts";
import { GLOBAL_KNOWLEDGE_NAMESPACE } from "../globalKnowledge.ts";
import { grepAgents } from "./agents.ts";
import {
  grepCommand,
  VALID_COMMANDS,
  chatPrompt,
  recentChatHistory,
  sourceIdentifier,
} from "./index.ts";

export const VALID_CHAT_MODE = ["automatic", "chat", "query"];

export async function streamChatWithWorkspace(
  response: Response,
  workspace: workspaces,
  message: string,
  chatMode = "automatic",
  user: Awaited<
    ReturnType<typeof import("../http/index.ts").userFromSession>
  > = null,
  thread: workspace_threads | null = null,
  attachments: Attachment[] = [],
  predefinedAgentId: string | number | null = null
) {
  const uuid = uuidv4();
  const updatedMessage = await grepCommand(message, user);

  if (updatedMessage === "/reset") {
    const data = await VALID_COMMANDS[updatedMessage](
      workspace,
      message,
      uuid,
      user,
      thread
    );
    writeResponseChunk(response, data);
    return;
  }

  // If is agent enabled chat we will exit this flow early.
  const isAgentChat = await grepAgents({
    uuid,
    response,
    message: updatedMessage,
    user,
    workspace,
    thread,
    attachments,
    predefinedAgentId,
  });
  if (isAgentChat) return;

  let connector;
  try {
    ({ connector } = await resolveProviderConnector({ workspace }));
  } catch (error) {
    writeResponseChunk(response, {
      id: uuid,
      type: "abort",
      textResponse: null,
      sources: [],
      close: true,
      error: `Model router error: ${errorMessage(error)}`,
    });
    return;
  }

  const VectorDb = getVectorDbClass();

  const messageLimit = workspace?.openAiHistory || 20;
  const hasVectorizedSpace = await VectorDb.hasNamespace(workspace.slug);
  const embeddingsCount = await VectorDb.namespaceCount(workspace.slug);
  const hasGlobalKnowledge = await VectorDb.hasNamespace(
    GLOBAL_KNOWLEDGE_NAMESPACE
  );

  // User is trying to query-mode chat a workspace that has no data in it - so
  // we should exit early as no information can be found under these conditions.
  if (
    (!hasVectorizedSpace || embeddingsCount === 0) &&
    !hasGlobalKnowledge &&
    chatMode === "query"
  ) {
    const textResponse =
      workspace?.queryRefusalResponse ??
      "There is no relevant information in this workspace to answer your query.";
    writeResponseChunk(response, {
      id: uuid,
      type: "textResponse",
      textResponse,
      sources: [],
      attachments,
      close: true,
      error: null,
    });
    await WorkspaceChats.new({
      workspaceId: workspace.id,
      prompt: message,
      response: {
        text: textResponse,
        sources: [],
        type: chatMode,
        attachments,
      },
      threadId: thread?.id || null,
      include: false,
      user,
    });
    return;
  }

  const { rawHistory, chatHistory } = await recentChatHistory({
    user,
    workspace,
    thread,
    messageLimit,
  });
  const pinnedDocs = await new DocumentManager({
    workspace,
    maxTokens: connector.promptWindowLimit(),
  }).pinnedDocs();
  const parsedFiles = await WorkspaceParsedFiles.getContextFiles(
    workspace,
    thread,
    user
  );
  const pinnedDocIdentifiers = pinnedDocs.map(sourceIdentifier);
  const documents = [...pinnedDocs, ...parsedFiles];
  const contextTexts = documents.map((doc) => doc.pageContent);
  const sources: unknown[] = documents.map(({ pageContent, ...metadata }) => ({
    text: pageContent.slice(0, 1_000) + "...continued on in source document...",
    ...metadata,
  }));

  const sharedVectorEntries = await retrieveSharedVectorContext({
    workspace,
    user,
    thread,
    query: updatedMessage,
    LLMConnector: connector,
    filterIdentifiers: pinnedDocIdentifiers,
  });
  const currentSources = sharedVectorEntries.map((entry) => ({
    ...entry.source,
    text: entry.source?.text ?? entry.text,
  }));
  // Include relevant history in the prompt, and cite only sources from this search.
  contextTexts.push(
    ...fillSourceWindow({
      nDocs: workspace.topN || 4,
      searchResults: currentSources,
      history: rawHistory,
      filterIdentifiers: pinnedDocIdentifiers,
    }).contextTexts
  );
  sources.push(...currentSources);

  // If in query mode and no context chunks are found from search, backfill, or pins -  do not
  // let the LLM try to hallucinate a response or use general knowledge and exit early
  if (chatMode === "query" && contextTexts.length === 0) {
    const textResponse =
      workspace?.queryRefusalResponse ??
      "There is no relevant information in this workspace to answer your query.";
    writeResponseChunk(response, {
      id: uuid,
      type: "textResponse",
      textResponse,
      sources: [],
      close: true,
      error: null,
    });

    await WorkspaceChats.new({
      workspaceId: workspace.id,
      prompt: message,
      response: {
        text: textResponse,
        sources: [],
        type: chatMode,
        attachments,
      },
      threadId: thread?.id || null,
      include: false,
      user,
    });
    return;
  }

  const systemPrompt = await chatPrompt(workspace, user, {
    prompt: updatedMessage,
    rawHistory,
  });
  const prompt = {
    systemPrompt,
    userPrompt: updatedMessage,
    contextTexts,
    chatHistory,
    attachments,
  };
  const options = {
    temperature: workspace.openAiTemp ?? connector.defaultTemp,
  };
  const frame = { uuid, sources };
  const { text: completeText, metrics } = await connector.completeWorkspaceChat(
    {
      prompt,
      history: rawHistory,
      temperature: options.temperature,
      response,
      frame,
    }
  );
  if (completeText) {
    const { chat, message: saveError } = await WorkspaceChats.new({
      workspaceId: workspace.id,
      prompt: message,
      response: {
        text: completeText,
        sources,
        type: chatMode,
        attachments,
        metrics,
      },
      threadId: thread?.id || null,
      user,
    });

    writeResponseChunk(response, {
      uuid,
      type: "finalizeResponseStream",
      close: true,
      error: saveError || false,
      chatId: chat?.id,
      metrics,
    });
    return;
  }

  writeResponseChunk(response, {
    uuid,
    type: "finalizeResponseStream",
    close: true,
    error: false,
    metrics,
  });
  return;
}
