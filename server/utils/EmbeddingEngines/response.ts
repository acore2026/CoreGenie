import { errorMessage } from "../errors/message.ts";

// Some compatible servers return the provider error inside an HTTP response.
export function embeddingError(cause: unknown) {
  const response =
    cause && typeof cause === "object" && "response" in cause
      ? cause.response
      : null;
  const data =
    response && typeof response === "object" && "data" in response
      ? response.data
      : null;
  const detail =
    data && typeof data === "object" && "error" in data ? data.error : null;
  const code =
    detail && typeof detail === "object" && "code" in detail
      ? detail.code
      : null;
  const status =
    response && typeof response === "object" && "status" in response
      ? response.status
      : null;
  const message =
    detail &&
    typeof detail === "object" &&
    "message" in detail &&
    typeof detail.message === "string"
      ? detail.message
      : errorMessage(cause);
  return { type: code || status || "failed_to_embed", message };
}
