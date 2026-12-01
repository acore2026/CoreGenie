import type { Response } from "express";
import {
  messageDelta,
  type AgentSubmission,
} from "../../agent-system/submission.ts";
import type { Attachment } from "../helpers/chat/responses.ts";
import { errorMessage } from "../errors/message.ts";

import { randomUUID as uuidv4 } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { WorkspaceChats } from "../../models/workspaceChats.ts";
import { CollectorApi } from "../collectorApi/index.ts";
import { writeResponseChunk } from "../helpers/chat/responses.ts";
import { grepAllSlashCommands } from "./index.ts";
import {
  hotdirPath,
  normalizePath,
  isWithin,
  sanitizeFileName,
} from "../files/index.ts";
import { runAgentToCompletion } from "../../agent-system/service.ts";

type ChatOptions = Pick<
  AgentSubmission,
  "workspace" | "user" | "thread" | "mode" | "attachments"
> & { message: string; reset?: boolean; sessionId?: string | null };

async function processDocumentAttachments(attachments: Attachment[] = []) {
  if (!Array.isArray(attachments) || attachments.length === 0)
    return { parsedDocuments: [], imageAttachments: [] };
  const documentAttachments: (Attachment & { contentString: string })[] = [];
  const imageAttachments: Attachment[] = [];
  for (const attachment of attachments) {
    if (
      typeof attachment?.contentString === "string" &&
      attachment.contentString &&
      attachment?.mime?.toLowerCase() === "application/anythingllm-document"
    )
      documentAttachments.push({
        ...attachment,
        contentString: attachment.contentString,
      });
    else imageAttachments.push(attachment);
  }
  if (documentAttachments.length === 0)
    return { parsedDocuments: [], imageAttachments };

  const collector = new CollectorApi();
  if (!(await collector.online()))
    return { parsedDocuments: [], imageAttachments };
  if (!fs.existsSync(hotdirPath)) fs.mkdirSync(hotdirPath, { recursive: true });

  const parsedDocuments = [];
  for (const attachment of documentAttachments) {
    try {
      const match = attachment.contentString.match(/^data:[^;]+;base64,(.+)$/);
      const buffer = Buffer.from(
        match?.[1] || attachment.contentString,
        "base64"
      );
      const filename = sanitizeFileName(
        normalizePath(attachment.name || `attachment-${uuidv4()}`)
      );
      const filePath = normalizePath(path.join(hotdirPath, filename));
      if (!isWithin(hotdirPath, filePath))
        throw new Error(`Invalid attachment path: ${filename}`);
      fs.writeFileSync(filePath, buffer);
      const parsed = await collector.parseDocument(filename);
      if (parsed && parsed.success && parsed.documents?.length)
        parsedDocuments.push(...parsed.documents);
    } catch (error) {
      console.error(`Failed to parse attachment: ${errorMessage(error)}`);
    }
  }
  return { parsedDocuments, imageAttachments };
}

async function prepareNativeRequest(
  message: string,
  attachments: Attachment[]
) {
  const processedMessage = await grepAllSlashCommands(message);
  const { parsedDocuments, imageAttachments } =
    await processDocumentAttachments(attachments);
  const documents = parsedDocuments
    .map((document, index) =>
      document?.pageContent
        ? `<attachment index="${index + 1}">\n${document.pageContent}\n</attachment>`
        : null
    )
    .filter(Boolean)
    .join("\n");
  return {
    prompt: documents
      ? `${processedMessage}\n\n<attachment_context>\n${documents}\n</attachment_context>`
      : processedMessage,
    attachments: imageAttachments,
  };
}

async function resetHistory({
  workspace,
  user,
  thread,
  sessionId = null,
  message,
}: ChatOptions) {
  await WorkspaceChats.markThreadHistoryInvalidV2({
    workspaceId: workspace.id,
    user_id: user?.id,
    thread_id: thread?.id,
    api_session_id: sessionId,
  });
  return !message?.length;
}

function resetResponse() {
  return {
    id: uuidv4(),
    type: "textResponse",
    textResponse: "Chat history was reset!",
    sources: [],
    close: true,
    error: null,
    metrics: {},
  };
}

async function runOptions(options: ChatOptions): Promise<AgentSubmission> {
  const request = await prepareNativeRequest(
    options.message,
    options.attachments || []
  );
  return {
    workspace: options.workspace,
    thread: options.thread ?? null,
    user: options.user ?? null,
    source: "api",
    mode: options.mode,
    prompt: request.prompt,
    attachments: request.attachments,
    configuration: {
      apiSessionId: options.sessionId ?? null,
      include: true,
      autoTitle: false,
    },
  };
}

async function chatSync(options: ChatOptions) {
  if (options.reset && (await resetHistory(options))) return resetResponse();
  const result = await runAgentToCompletion(await runOptions(options));
  return {
    id: result.run.id,
    type: "textResponse",
    textResponse: result.textResponse,
    sources: result.sources,
    close: true,
    error: null,
    metrics: {},
    chatId: result.chatId,
  };
}

async function streamChat(options: ChatOptions & { response: Response }) {
  const { response } = options;
  if (options.reset && (await resetHistory(options))) {
    writeResponseChunk(response, resetResponse());
    return;
  }
  const result = await runAgentToCompletion(await runOptions(options), {
    onEvent: async (event) => {
      const delta = messageDelta(event);
      if (delta === null) return;
      writeResponseChunk(response, {
        uuid: event.runId,
        type: "textResponseChunk",
        textResponse: delta,
        sources: [],
        close: false,
        error: false,
      });
    },
  });
  writeResponseChunk(response, {
    uuid: result.run.id,
    type: "finalizeResponseStream",
    close: true,
    error: false,
    chatId: result.chatId,
    metrics: {},
    sources: result.sources,
  });
}

export const ApiChatHandler = { chatSync, streamChat };
