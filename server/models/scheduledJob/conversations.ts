import type { Prisma } from "@prisma/client";
interface RunReader {
  get(
    where: { id: number },
    include: { job: true }
  ): Promise<Prisma.scheduled_job_runsGetPayload<{
    include: { job: true };
  }> | null>;
}
import { errorMessage } from "../../utils/errors/message.ts";
import { parseJsonObject } from "../../utils/http/jsonObject.ts";
export const runConversations = {
  /**
   * Continue a run in a workspace thread.
   * This will create a new workspace and thread specific for the run if they do not exist, and add the run's response to the thread.
   * @param {number} runId - The ID of the run to continue.
   * @returns {Promise<{workspace: import("@prisma/client").workspaces | null, thread: import("@prisma/client").workspace_threads | null, error: string | null}>} A promise that resolves to an object containing the workspace, thread, and an error message if applicable.
   */
  continueInThread: async function (this: RunReader, runId: number) {
    try {
      const { Workspace } = await import("../workspace.ts");
      const { WorkspaceThread } = await import("../workspaceThread.ts");
      const { WorkspaceChats } = await import("../workspaceChats.ts");

      const run = await this.get({ id: Number(runId) }, { job: true });
      if (!run) throw new Error("Run not found");

      const result = parseJsonObject(run.result);
      const responseText = result?.text || "No response was generated.";

      // Get or create the "Scheduled Jobs" workspace
      const { workspace, error: workspaceError } = await Workspace.upsert(
        { slug: "scheduled-jobs" },
        {
          name: "Scheduled Jobs",
          slug: "scheduled-jobs",
          chatMode: "automatic",
        }
      );
      if (!workspace || workspaceError)
        throw new Error(workspaceError || "Failed to create workspace");

      const { thread, message: threadError } =
        await WorkspaceThread.new(workspace);
      if (!thread || threadError)
        throw new Error(threadError || "Failed to create thread");

      await WorkspaceChats.new({
        workspaceId: workspace.id,
        prompt: run.job.prompt,
        response: {
          text: responseText,
          sources: result.sources || [],
          outputs: result.outputs || [],
          type: "chat",
        },
        threadId: thread.id,
        include: true,
      });

      return {
        workspace,
        thread,
        error: null,
      };
    } catch (error) {
      return {
        workspace: null,
        thread: null,
        error: errorMessage(error) ?? "Unknown error",
      };
    }
  },

  continueInWorkspace: async function <W extends { id: number }>(
    this: RunReader,
    runId: number,
    workspace: W,
    user: { id: number } | null = null
  ) {
    try {
      const { WorkspaceThread } = await import("../workspaceThread.ts");
      const { WorkspaceChats } = await import("../workspaceChats.ts");
      const run = await this.get({ id: Number(runId) }, { job: true });
      if (!run || run.job.workspace_id !== workspace.id)
        throw new Error("Run not found");
      const result = parseJsonObject(run.result);
      const { thread, message } = await WorkspaceThread.new(
        workspace,
        user?.id || null,
        { name: run.job.name }
      );
      if (!thread) throw new Error(message || "Failed to create thread");
      await WorkspaceChats.new({
        workspaceId: workspace.id,
        prompt: run.job.prompt,
        response: {
          text: result?.text || "这次运行没有生成可保存的回复。",
          sources: result?.sources || [],
          outputs: result?.outputs || [],
          type: "chat",
        },
        user: user || null,
        threadId: thread.id,
        include: true,
      });
      return { workspace, thread, error: null };
    } catch (error) {
      return { workspace: null, thread: null, error: errorMessage(error) };
    }
  },
};
