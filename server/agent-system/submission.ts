import type { workspaces, workspace_threads, users } from "@prisma/client";
import type { Attachment } from "../utils/helpers/chat/responses.ts";
import type { normalizeEvent } from "../models/agentRunEvent.ts";

export interface AgentSubmission {
  workspace: workspaces;
  user?: Pick<users, "id"> | null;
  thread?: Pick<workspace_threads, "id" | "slug"> | null;
  agentId?: number | null;
  source?: string;
  mode?: string | null;
  prompt: string;
  attachments?: Attachment[];
  configuration?: Record<string, unknown>;
}

export type RunEvent = NonNullable<ReturnType<typeof normalizeEvent>>;
export interface FollowOptions {
  after?: number;
  onEvent?: (event: RunEvent) => void | Promise<void>;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export function messageDelta(event: RunEvent) {
  const { payload } = event;
  if (
    event.type === "message.delta" &&
    payload &&
    typeof payload === "object" &&
    "delta" in payload &&
    typeof payload.delta === "string"
  )
    return payload.delta;
  return null;
}
