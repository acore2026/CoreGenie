import { safeJsonParse } from "../utils/http/jsonObject.ts";
import type { Attachment } from "../utils/helpers/chat/responses.ts";
import type { workspace_chats } from "@prisma/client";
import { WORKSPACE_FILE_MIME } from "./attachments.ts";

export function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}
function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map(contentText).join("");
  if (!record(content)) return "";
  if (typeof content.text === "string") return content.text;
  if (typeof content.output_text === "string") return content.output_text;
  if (
    ["text", "text_delta", "output_text"].includes(String(content.type)) &&
    typeof content.content === "string"
  )
    return content.content;
  return "";
}

function messageRole(message: unknown) {
  if (!record(message)) return "";
  return (
    (typeof message.getType === "function" ? message.getType() : "") ||
    message?.type ||
    message?.role ||
    ""
  );
}

function isAssistantMessage(message: unknown) {
  return ["ai", "assistant"].includes(messageRole(message));
}

function persistedHistory(
  rows: Pick<workspace_chats, "prompt" | "response">[] = []
) {
  const messages = [];
  for (const row of rows) {
    messages.push({ role: "user", content: row.prompt });
    const response = safeJsonParse(row.response, {});
    if (record(response) && typeof response.text === "string" && response.text)
      messages.push({ role: "assistant", content: response.text });
  }
  return messages;
}

function normalizedHistory(entries: unknown[] = []) {
  if (!Array.isArray(entries)) return [];
  return entries.flatMap((entry) => {
    if (!record(entry)) return [];
    if (typeof entry.prompt === "string" && typeof entry.response === "string")
      return persistedHistory([
        { prompt: entry.prompt, response: entry.response },
      ]);
    const role = entry.role || entry.type;
    if (
      typeof role !== "string" ||
      !["user", "assistant", "system"].includes(role)
    )
      return [];
    const content = entry.content;
    return [
      {
        role,
        content: Array.isArray(content)
          ? content
          : typeof content === "string"
            ? content
            : "",
      },
    ];
  });
}

function isImageAttachment(attachment: Attachment) {
  return Boolean(
    attachment?.contentString &&
    (String(attachment.mime || "").startsWith("image/") ||
      String(attachment.contentString).startsWith("data:image/"))
  );
}

function userContent(prompt: string, attachments: Attachment[] = []) {
  if (!Array.isArray(attachments) || attachments.length === 0) return prompt;
  const workspaceFiles = attachments.filter(
    (attachment) => attachment?.mime === WORKSPACE_FILE_MIME
  );
  const fileContext = workspaceFiles.length
    ? `\n\n<workspace_files>\n${workspaceFiles
        .map(
          (attachment) =>
            `- ${attachment.name || "file"}: ${attachment.contentString}`
        )
        .join("\n")}\n</workspace_files>`
    : "";
  const text = `${prompt}${fileContext}`;
  const images = attachments.filter(isImageAttachment);
  if (!images.length) return text;
  return [
    { type: "text", text },
    ...images.map((attachment) => ({
      type: "image_url",
      image_url: { url: attachment.contentString, detail: "high" },
    })),
  ];
}

function finalText(state: unknown) {
  const messages =
    record(state) && Array.isArray(state.messages) ? state.messages : [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (isAssistantMessage(message)) {
      const text = contentText(message.content);
      if (text) return text;
    }
  }
  return "";
}

export {
  contentText,
  isAssistantMessage,
  messageRole,
  persistedHistory,
  normalizedHistory,
  userContent,
  isImageAttachment,
  finalText,
};
