import { safeJsonParse } from "./index.js";

export function parseJsonObject(
  encoded: string | null
): Record<string, unknown> {
  const value = safeJsonParse(encoded, {});
  return value && typeof value === "object" && !Array.isArray(value)
    ? { ...value }
    : {};
}
