import type { RegisteredTool } from "./descriptor.ts";
import type { AgentToolContext } from "./context.ts";
import type { z } from "zod";
import type { ToolRunnableConfig } from "@langchain/core/tools";
const DEFAULT_RESULT_BYTES = 32 * 1024;
interface ToolOptions<S extends RegisteredTool["schema"], C, R> {
  id: string;
  name?: string;
  description: string;
  schema: S;
  execute: (
    args: S extends z.ZodType ? z.output<S> : Record<string, unknown>,
    context: C,
    config: ToolRunnableConfig
  ) => R;
  action?: boolean;
  effect?: "read" | "write" | "destructive";
  idempotency?: "none" | "safe" | "keyed";
  retry?: { maxAttempts: number } | null;
  maxResultBytes?: number;
  concurrencyKey?: string | null;
  capabilities?: string[];
  activity?:
    | string
    | ((
        args: S extends z.ZodType ? z.output<S> : Record<string, unknown>
      ) => string)
    | null;
  failureScope?: string | null;
  failureFamily?:
    | ((
        args: S extends z.ZodType ? z.output<S> : Record<string, unknown>
      ) => { key: string; recovery?: boolean; blockedSummary?: string } | null)
    | null;
  maxFailureFamilyAttempts?: number;
}
export function defineTool<
  S extends RegisteredTool["schema"],
  C = AgentToolContext,
  R = unknown,
>({
  id,
  name = id,
  description,
  schema,
  execute,
  action = true,
  effect = action ? "write" : "read",
  idempotency = action ? "none" : "safe",
  retry = null,
  maxResultBytes = DEFAULT_RESULT_BYTES,
  concurrencyKey = null,
  capabilities = [],
  activity = null,
  failureScope = null,
  failureFamily = null,
  maxFailureFamilyAttempts = 2,
}: ToolOptions<S, C, R>) {
  if (!id || !description || !schema || typeof execute !== "function")
    throw new Error(
      "Tool descriptors require id, description, schema, and execute."
    );
  if (!["read", "write", "destructive"].includes(effect))
    throw new Error(`Invalid effect for tool "${id}".`);
  if (!["safe", "keyed", "none"].includes(idempotency))
    throw new Error(`Invalid idempotency for tool "${id}".`);
  return Object.freeze({
    id,
    name,
    description,
    schema,
    execute,
    action,
    effect,
    idempotency,
    retry: retry || { maxAttempts: effect === "read" ? 2 : 1 },
    maxResultBytes,
    concurrencyKey,
    capabilities,
    activity,
    failureScope,
    failureFamily,
    maxFailureFamilyAttempts: Math.max(
      1,
      Number(maxFailureFamilyAttempts) || 2
    ),
  });
}
