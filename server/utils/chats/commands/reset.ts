import { WorkspaceChats } from "../../../models/workspaceChats.ts";

async function resetMemory(
  workspace: { id: number },
  _message: string,
  msgUUID: string,
  user: { id: number } | null = null,
  thread: { id: number } | null = null
) {
  // If thread is present we are wanting to reset this specific thread. Not the whole workspace.
  thread
    ? await WorkspaceChats.markThreadHistoryInvalid(
        workspace.id,
        user,
        thread.id
      )
    : await WorkspaceChats.markHistoryInvalid(workspace.id, user);

  return {
    uuid: msgUUID,
    type: "textResponse",
    textResponse: "Chat memory was reset!",
    sources: [],
    close: true,
    error: false,
    action: "reset_chat",
  };
}

export { resetMemory };
