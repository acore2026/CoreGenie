import { jsonrepair } from "jsonrepair";
import extract from "extract-json-from-string";

export function safeJsonParse(
  jsonString: string | null | undefined,
  fallback: unknown = null
): unknown {
  if (jsonString == null) return fallback;

  try {
    return JSON.parse(jsonString);
  } catch {}

  if (jsonString?.startsWith("[") || jsonString?.startsWith("{")) {
    try {
      const repairedJson = jsonrepair(jsonString);
      return JSON.parse(repairedJson);
    } catch {}
  }

  try {
    return extract(jsonString)?.[0] || fallback;
  } catch {}

  return fallback;
}

export function parseJsonObject(
  encoded: string | null
): Record<string, unknown> {
  const value = safeJsonParse(encoded, {});
  return value && typeof value === "object" && !Array.isArray(value)
    ? { ...value }
    : {};
}
