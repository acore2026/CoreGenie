import { record } from "../../../agent-system/message.ts";
/**
 * Extracts text content from a multimodal message
 * If the content has multiple text items, it will join them together with a newline.
 * @param {string|Array} content - Message content that could be string or array of content objects
 * @returns {string} - The text content
 */
function extractTextContent(content: unknown) {
  if (!Array.isArray(content))
    return typeof content === "string" ? content : "";
  return content
    .filter(
      (item) =>
        record(item) && item.type === "text" && typeof item.text === "string"
    )
    .map((item) => item.text)
    .join("\n");
}

/**
 * Detects mime type from a base64 data URL string, defaults to PNG if not detected
 * @param {string} dataUrl - The data URL string (e.g. data:image/jpeg;base64,...)
 * @returns {string} - The mime type or 'image/png' if not detected
 */
function getMimeTypeFromDataUrl(dataUrl: string) {
  try {
    const matches = dataUrl.match(/^data:([^;]+);base64,/);
    return matches ? matches[1].toLowerCase() : "image/png";
  } catch {
    return "image/png";
  }
}

/**
 * Extracts attachments from a multimodal message
 * The attachments provided are in OpenAI format since this util is used in the OpenAI compatible chat.
 * However, our backend internal chat uses the Attachment type we use elsewhere in the app so we have to convert it.
 * @param {Array} content - Message content that could be string or array of content objects
 * @returns {import("../../../utils/helpers/index.ts").Attachment[]} - The attachments
 */
function extractAttachments(content: unknown) {
  if (!Array.isArray(content)) return [];
  return content
    .flatMap((item): string[] =>
      record(item) &&
      item.type === "image_url" &&
      record(item.image_url) &&
      typeof item.image_url.url === "string"
        ? [item.image_url.url]
        : []
    )
    .map((url, index) => ({
      name: `uploaded_image_${index}`,
      mime: getMimeTypeFromDataUrl(url),
      contentString: url,
    }));
}

export { extractTextContent, extractAttachments };
