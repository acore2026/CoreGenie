// Only named conversations in explicitly collaborative public workspaces
// are jointly editable. Personal default conversations are not shared.
function canCollaborateOnThread(
  user: { id: number } | null | undefined,
  workspace: { id: number; accessMode?: string } | null | undefined,
  thread: { id: number; workspace_id: number } | null | undefined
) {
  return Boolean(
    user?.id &&
    workspace?.accessMode === "public_collaborative" &&
    thread?.id &&
    thread.workspace_id === workspace.id
  );
}

export { canCollaborateOnThread };
