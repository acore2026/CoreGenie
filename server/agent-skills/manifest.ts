import YAML from "yaml";
import { errorMessage } from "../utils/errors/message.ts";
export const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export interface SkillManifest {
  name: string;
  description: string;
  license?: string | null;
  compatibility?: string | null;
  metadata?: Record<string, string>;
  allowedTools?: string;
}
export function skillMarkdown({
  name,
  description,
  body,
  manifest = {},
}: {
  name: string;
  description: string;
  body: string;
  manifest?: Partial<SkillManifest>;
}) {
  const frontmatter = {
    name,
    description,
    ...(manifest.license ? { license: manifest.license } : {}),
    ...(manifest.compatibility
      ? { compatibility: manifest.compatibility }
      : {}),
    ...(manifest.metadata && Object.keys(manifest.metadata).length
      ? { metadata: manifest.metadata }
      : {}),
    ...(manifest.allowedTools
      ? { "allowed-tools": manifest.allowedTools }
      : {}),
  };
  return `---\n${YAML.stringify(frontmatter).trimEnd()}\n---\n\n${String(
    body || ""
  ).trim()}\n`;
}

export function parseSkillMarkdown(
  source: unknown,
  { directoryName = null }: { directoryName?: string | null } = {}
) {
  const text = String(source || "").replace(/\r\n/g, "\n");
  const match = text.match(/^---\n([\s\S]*?)\n---(?:\n|$)([\s\S]*)$/);
  const errors = [];
  const warnings: string[] = [];
  if (!match)
    return {
      valid: false,
      errors: ["SKILL.md must begin with YAML frontmatter."],
      warnings,
      manifest: null,
      body: "",
      source: text,
    };

  let raw: unknown;
  try {
    raw = YAML.parse(match[1]);
  } catch (error) {
    return {
      valid: false,
      errors: [`Invalid YAML frontmatter: ${errorMessage(error)}`],
      warnings,
      manifest: null,
      body: match[2],
      source: text,
    };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    errors.push("YAML frontmatter must be a mapping.");
    raw = {};
  }

  const manifest = raw as Record<string, unknown>;
  const name = typeof manifest.name === "string" ? manifest.name.trim() : "";
  const description =
    typeof manifest.description === "string" ? manifest.description.trim() : "";
  if (!name) errors.push("name is required.");
  else if (name.length > 64 || !SKILL_NAME_PATTERN.test(name))
    errors.push(
      "name must be 1-64 lowercase letters, numbers, or single hyphens."
    );
  if (directoryName && name && directoryName !== name)
    errors.push(`name must match its directory (${directoryName}).`);
  if (!description) errors.push("description is required.");
  else if (description.length > 1024)
    errors.push("description must not exceed 1024 characters.");
  if (
    manifest.compatibility != null &&
    (typeof manifest.compatibility !== "string" ||
      manifest.compatibility.length > 500)
  )
    errors.push("compatibility must be a string of at most 500 characters.");
  if (manifest.license != null && typeof manifest.license !== "string")
    errors.push("license must be a string.");
  if (
    manifest["allowed-tools"] != null &&
    typeof manifest["allowed-tools"] !== "string"
  )
    errors.push("allowed-tools must be a space-separated string.");
  if (manifest.metadata != null) {
    if (
      typeof manifest.metadata !== "object" ||
      Array.isArray(manifest.metadata)
    ) {
      errors.push("metadata must be a string-to-string mapping.");
    } else if (
      Object.values(manifest.metadata).some(
        (value) => typeof value !== "string"
      )
    ) {
      errors.push("Every metadata value must be a string.");
    }
  }

  const body = match[2].trim();
  const lines = body ? body.split("\n").length : 0;
  if (lines > 500)
    warnings.push(
      `SKILL.md body has ${lines} lines; the specification recommends fewer than 500.`
    );

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    manifest: {
      ...manifest,
      name,
      description,
      license: typeof manifest.license === "string" ? manifest.license : null,
      compatibility:
        typeof manifest.compatibility === "string"
          ? manifest.compatibility
          : null,
      metadata: Object.fromEntries(
        Object.entries(manifest.metadata || {}).filter(
          (pair): pair is [string, string] => typeof pair[1] === "string"
        )
      ),
      allowedTools:
        typeof manifest["allowed-tools"] === "string"
          ? manifest["allowed-tools"]
          : "",
    },
    body,
    source: text,
  };
}
