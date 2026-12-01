import { WorkspaceChats } from "../../../models/workspaceChats.ts";
import { SystemSettings } from "../../../models/systemSettings.ts";
import { safeJsonParse } from "../../http/index.ts";

export const validExportTypes = ["json", "csv", "jsonl", "jsonAlpaca"];
type Chat = Awaited<ReturnType<typeof WorkspaceChats.whereWithData>>[number];
type ImagePart = { type: "image"; image: string };
type TextPart = { type: "text"; text?: string };
type Conversation = {
  messages: {
    role: "system" | "user" | "assistant";
    content: (TextPart | ImagePart)[];
  }[];
};

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}

function savedResponse(chat: Chat) {
  const response = object(safeJsonParse(chat.response));
  const images: ImagePart[] = [];
  for (const item of Array.isArray(response.attachments)
    ? response.attachments
    : []) {
    const { contentString, mime } = object(item);
    if (typeof contentString !== "string") continue;
    images.push({
      type: "image",
      image: contentString.startsWith("data:")
        ? contentString
        : `data:${mime};base64,${contentString}`,
    });
  }
  return {
    text: typeof response.text === "string" ? response.text : undefined,
    sources: Array.isArray(response.sources)
      ? response.sources.map((source) => object(source).text)
      : [],
    images,
  };
}

function systemPrompt(chat: Chat) {
  return (
    (chat.workspace && "openAiPrompt" in chat.workspace
      ? chat.workspace.openAiPrompt
      : null) ?? SystemSettings.saneDefaultSystemPrompt
  );
}

function alpacaRecord(chat: Chat) {
  const { sources, text } = savedResponse(chat);
  const context = sources
    .map(
      (source, index) =>
        `[CONTEXT ${index}]:\n${source}\n[END CONTEXT ${index}]\n\n`
    )
    .join("");
  return {
    instruction: systemPrompt(chat) + (context ? "\nContext:\n" + context : ""),
    input: chat.prompt,
    output: text,
  };
}

function conversations(chats: Chat[]) {
  const records: Record<number, Conversation> = {};
  for (const chat of chats) {
    const { text, images } = savedResponse(chat);
    const record = (records[chat.workspaceId] ??= {
      messages: [
        {
          role: "system",
          content: [{ type: "text", text: systemPrompt(chat) }],
        },
      ],
    });
    record.messages.push(
      {
        role: "user",
        content: [{ type: "text", text: chat.prompt }, ...images],
      },
      { role: "assistant", content: [{ type: "text", text }] }
    );
  }
  return records;
}

function tableRows(
  chats: Chat[],
  includeImages: boolean
): Record<string, unknown>[] {
  return chats.map((chat) => {
    const { text, images } = savedResponse(chat);
    return {
      id: chat.id,
      prompt: chat.prompt,
      response: text,
      sent_at: chat.createdAt,
      ...(includeImages ? { attachments: images } : {}),
      workspace: chat.workspace?.name ?? "unknown workspace",
      username:
        chat.user?.username ??
        (chat.api_session_id !== null ? "API" : "unknown user"),
      rating:
        chat.feedbackScore === null
          ? "--"
          : chat.feedbackScore
            ? "GOOD"
            : "BAD",
    };
  });
}

function csv(rows: Record<string, unknown>[]) {
  const headers = [
    ...new Set([
      "id",
      "workspace",
      "prompt",
      "response",
      "sent_at",
      ...rows.flatMap(Object.keys),
    ]),
  ];
  const lines = rows.map((row) =>
    headers
      .map(
        (key) =>
          `"${String(row[key] ?? "")
            .replaceAll('"', '""')
            .replaceAll("\n", " ")}"`
      )
      .join(",")
  );
  return [headers.join(","), ...lines].join("\n");
}

async function readChats(format: string, chatType: string) {
  if (!validExportTypes.includes(format))
    throw new Error(`Invalid export type: ${format}`);
  if (chatType !== "workspace")
    throw new Error(`Invalid chat type: ${chatType}`);
  return WorkspaceChats.whereWithData(
    {},
    null,
    null,
    { id: "asc" },
    format === "jsonAlpaca" || format === "jsonl"
  );
}

export async function prepareChatsForExport(
  format = "jsonl",
  chatType = "workspace"
) {
  const chats = await readChats(format, chatType);
  if (format === "jsonl") return conversations(chats);
  if (format === "jsonAlpaca") return chats.map(alpacaRecord);
  return tableRows(chats, format === "json");
}

export async function exportChatsAsType(
  format = "jsonl",
  chatType = "workspace"
) {
  if (format === "csv") {
    const chats = await readChats(format, chatType);
    return { contentType: "text/csv", data: csv(tableRows(chats, false)) };
  }
  const prepared = await prepareChatsForExport(format, chatType);
  return format === "jsonl"
    ? {
        contentType: "application/jsonl",
        data: Object.values(prepared)
          .map((value) => JSON.stringify(value))
          .join("\n"),
      }
    : {
        contentType: "application/json",
        data: JSON.stringify(prepared, null, 4),
      };
}
