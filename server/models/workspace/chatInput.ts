export interface ChatInput {
  workspaceId: number;
  prompt: string;
  response?: unknown;
  user?: { id: number } | null;
  threadId?: number | null;
  include?: boolean;
  apiSessionId?: string | null;
}
