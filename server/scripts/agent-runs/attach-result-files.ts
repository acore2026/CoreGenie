import { pathToFileURL } from "node:url";
// Restore download cards for an existing chat without changing its response text.
import fs from "fs/promises";
import prisma from "../../utils/prisma/index.ts";
import { AgentRun } from "../../models/agentRun.ts";
import { AgentRunTask } from "../../models/agentRunTask.ts";
import { AgentRunArtifact } from "../../models/agentRunArtifact.ts";
import { filesystem } from "../../services/workspaceFiles/manager.ts";
import {
  registerRunArtifacts,
  collectRunOutputs,
} from "../../agent-system/artifactRegistration.ts";

async function attachResultFiles(
  runId: string,
  { backupPath }: { backupPath?: string } = {}
) {
  if (!backupPath) throw new Error("A response backup path is required.");
  const run = await AgentRun.get(runId);
  if (!run || !AgentRun.isTerminal(run.status))
    throw new Error("An existing terminal run is required.");
  const chat = await prisma.workspace_chats.findFirst({
    where: {
      workspaceId: run.workspace_id,
      thread_id: run.thread_id,
      include: true,
      response: { contains: `"agentRunId":${JSON.stringify(run.id)}` },
    },
  });
  if (!chat) return { runId, action: "no_chat" };
  const response = JSON.parse(chat.response);
  if (response.agentRunId !== run.id) throw new Error("Chat/run mismatch.");
  const workspace = await prisma.workspaces.findUnique({
    where: { id: run.workspace_id },
  });
  if (!workspace) throw new Error("Workspace not found.");
  const workspaceManager = filesystem.forWorkspace(workspace.id);
  await workspaceManager.ensureInitialized();
  const registered = await registerRunArtifacts({
    runId,
    tasks: (await AgentRunTask.list(runId)).filter((task) => task !== null),
    finalResponse: response.text,
    restoreLegacy: true,
    workspaceManager,
  });
  const artifacts = (await AgentRunArtifact.forRun(runId)).filter(
    (artifact) => artifact !== null
  );
  const outputs = await collectRunOutputs({
    runId,
    workspace,
    workspaceManager,
    artifacts: [...registered, ...artifacts],
  });
  type Output = {
    type?: string;
    payload?: {
      artifactId?: string;
      workspaceSlug?: string;
      path?: string;
      storageFilename?: string;
    };
  };
  const old: Output[] = response.outputs || [];
  const key = (output: Output) =>
    `${output.type}:${output.payload?.workspaceSlug}:${output.payload?.path || output.payload?.storageFilename}`;
  const seen = new Set(old.map(key));
  const added = outputs.filter((output) => !seen.has(key(output)));
  const managedIds = new Set(artifacts.map((artifact) => artifact.id));
  const preserved = old.filter(
    (output) =>
      !output.payload?.artifactId || !managedIds.has(output.payload.artifactId)
  );
  const preservedKeys = new Set(preserved.map(key));
  const nextOutputs = [
    ...preserved,
    ...outputs.filter((output) => !preservedKeys.has(key(output))),
  ];
  if (JSON.stringify(nextOutputs) === JSON.stringify(old))
    return { runId, action: "unchanged", count: old.length };
  await fs.appendFile(
    backupPath,
    JSON.stringify({ chatId: chat.id, runId, response: chat.response }) + "\n",
    { mode: 0o600 }
  );
  const changed = await prisma.workspace_chats.updateMany({
    where: { id: chat.id, response: chat.response },
    data: {
      response: JSON.stringify({ ...response, outputs: nextOutputs }),
    },
  });
  return {
    runId,
    chatId: chat.id,
    action: changed.count ? "attached" : "chat_changed",
    added: changed.count ? added.length : 0,
    count: nextOutputs.length,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [runId, backupPath] = process.argv.slice(2);
  attachResultFiles(runId, { backupPath })
    .then((result) => console.log(JSON.stringify(result)))
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
export { attachResultFiles };
