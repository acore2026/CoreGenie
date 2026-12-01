import { errorMessage } from "./errors/message.ts";
import { serverRoot } from "./paths.mts";
import fs from "node:fs/promises";
import path from "node:path";

const WORKSPACE_AGENT_FILENAME = "agent.md";
const MAX_WORKSPACE_AGENT_BYTES = 32 * 1024;

function workspaceFilesystemRoot(workspaceId: number | null | undefined) {
  const parsed = Number(workspaceId);
  if (!Number.isInteger(parsed) || parsed < 1) return null;
  const storageRoot =
    process.env.STORAGE_DIR || path.resolve(serverRoot, "storage");
  return path.join(
    storageRoot,
    "anythingllm-fs",
    "workspaces",
    `workspace-${parsed}`
  );
}

async function deleteWorkspaceFilesystemRoot(
  workspaceId: number | null | undefined
) {
  const parsed = Number(workspaceId);
  const root = workspaceFilesystemRoot(parsed);
  if (!root) return false;

  const expectedParent = path.resolve(
    process.env.STORAGE_DIR || path.resolve(serverRoot, "storage"),
    "anythingllm-fs",
    "workspaces"
  );
  const resolvedRoot = path.resolve(root);
  if (
    path.dirname(resolvedRoot) !== expectedParent ||
    path.basename(resolvedRoot) !== `workspace-${parsed}`
  )
    throw new Error("Refusing to delete an invalid workspace filesystem root.");

  try {
    const stats = await fs.lstat(resolvedRoot);
    if (stats.isSymbolicLink()) {
      await fs.unlink(resolvedRoot);
      return true;
    }
    if (!stats.isDirectory())
      throw new Error("Workspace filesystem root is not a directory.");
    await fs.rm(resolvedRoot, { recursive: true, force: false });
    return true;
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ENOENT"
    )
      return false;
    throw error;
  }
}

async function loadWorkspaceAgentInstructions(
  workspace: { id: number } | null
) {
  const root = workspaceFilesystemRoot(workspace?.id);
  if (!root) return "";
  const instructionPath = path.join(root, WORKSPACE_AGENT_FILENAME);
  let handle;

  try {
    const stats = await fs.lstat(instructionPath);
    if (!stats.isFile() || stats.isSymbolicLink()) return "";

    handle = await fs.open(instructionPath, "r");
    const bytesToRead = Math.min(stats.size, MAX_WORKSPACE_AGENT_BYTES + 1);
    const buffer = Buffer.alloc(bytesToRead);
    const { bytesRead } = await handle.read(buffer, 0, bytesToRead, 0);
    const truncated = stats.size > MAX_WORKSPACE_AGENT_BYTES;
    const content = buffer
      .subarray(0, Math.min(bytesRead, MAX_WORKSPACE_AGENT_BYTES))
      .toString("utf8")
      .trim();
    if (!content) return "";
    return truncated
      ? `${content}\n\n[agent.md truncated at ${MAX_WORKSPACE_AGENT_BYTES} bytes]`
      : content;
  } catch (error) {
    if (!(
      error &&
      typeof error === "object" &&
      "code" in error &&
      ["ENOENT", "ENOTDIR"].includes(String(error.code))
    ))
      console.warn(
        `[workspace-agent-instructions] Could not read workspace ${workspace?.id} agent.md: ${errorMessage(error)}`
      );
    return "";
  } finally {
    await handle?.close().catch(() => null);
  }
}

export {
  deleteWorkspaceFilesystemRoot,
  MAX_WORKSPACE_AGENT_BYTES,
  WORKSPACE_AGENT_FILENAME,
  loadWorkspaceAgentInstructions,
  workspaceFilesystemRoot,
};
