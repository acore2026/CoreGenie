import type { RuntimeContext, RuntimeResult } from "./types.ts";
import type { resolveAgent } from "../../resources/agents.ts";
import { errorMessage } from "../../utils/errors/message.ts";
import { record } from "../message.ts";
type Invocation = Pick<
  RuntimeContext,
  | "workspace"
  | "user"
  | "emit"
  | "signal"
  | "runnableConfig"
  | "budget"
  | "inheritedSkills"
  | "depth"
  | "maxLocalToolCalls"
> & {
  parentRun: RuntimeContext["run"];
  agent: NonNullable<Awaited<ReturnType<typeof resolveAgent>>>;
  prompt: string;
  checkpointThreadId: string;
  resume?: unknown;
  runId?: string | null;
  runtimeKey?: string | null;
};
import { createRuntimeSnapshot } from "../runtimeSnapshot.ts";
import { requireRuntime } from "./registry.ts";
import { restoreActivatedSkills } from "../activatedSkills.ts";
import { AgentRun } from "../../models/agentRun.ts";

async function invokeAgentRuntime({
  parentRun,
  workspace,
  user,
  agent,
  prompt,
  checkpointThreadId,
  emit,
  signal,
  runnableConfig = {},
  budget = null,
  inheritedSkills = [],
  depth = 0,
  maxLocalToolCalls = 250,
  resume = null,
  runId = null,
  runtimeKey = null,
}: Invocation): Promise<RuntimeResult> {
  const snapshot = await createRuntimeSnapshot({
    agent,
    workspace,
    user,
    configuration: parentRun.configuration,
  });
  const effectiveRunId = runId || parentRun.id;
  const effectiveRuntimeKey =
    runtimeKey || parentRun.runtimeKey || "default-react";
  let childRun = await AgentRun.get(effectiveRunId);
  if (!childRun) {
    childRun = await AgentRun.create({
      id: effectiveRunId,
      workspaceId: parentRun.workspace_id,
      userId: parentRun.user_id,
      agentId: agent.id,
      source: "subagent",
      mode: parentRun.mode || "automatic",
      prompt,
      configuration: {
        ...parentRun.configuration,
        recover: false,
        resume,
      },
      runtimeKey: effectiveRuntimeKey,
      runtimeVersion: 1,
      runtimeSnapshot: snapshot.runtimeSnapshot,
      parentRunId: parentRun.id,
      policySnapshot: parentRun.policySnapshot || {},
    });
  }
  if (!childRun) throw new Error("Delegated Agent run could not be created.");
  childRun = await AgentRun.update(
    effectiveRunId,
    {
      status: "running",
      startedAt: childRun.startedAt || new Date(),
    },
    { onlyActive: true }
  );
  childRun ??= await AgentRun.get(effectiveRunId);
  if (!childRun) throw new Error("Delegated Agent run could not be loaded.");
  if (AgentRun.isTerminal(childRun.status)) {
    if (childRun.status === "completed" || childRun.status === "partial")
      return {
        kind: "completed",
        text: childRun.finalResponse || "",
        partial: childRun.status === "partial",
        sources: [],
      };
    throw new Error(
      childRun.error || `Delegated Agent run ${childRun.status}.`
    );
  }
  const run = {
    ...childRun,
    id: effectiveRunId,
    agent_id: agent.id,
    prompt: String(prompt),
    attachments: [],
    checkpointThreadId,
    configuration: {
      ...parentRun.configuration,
      recover: false,
      resume,
    },
    ...snapshot,
    runtimeKey: effectiveRuntimeKey,
    runtimeVersion: 1,
  };
  const { runtime } = await requireRuntime(run.runtimeKey, run.runtimeVersion);
  const activatedSkillScope = new Map();
  await restoreActivatedSkills(
    inheritedSkills,
    workspace,
    activatedSkillScope,
    user?.id ?? run?.user_id
  );
  try {
    const result = await runtime.executeSegment({
      run,
      workspace,
      user,
      thread: null,
      agent: snapshot.runtimeSnapshot.agent,
      history: [],
      emit,
      signal,
      runnableConfig,
      onToken: async () => {},
      budget,
      activatedSkillScope,
      inheritedSkills,
      depth,
      maxLocalToolCalls,
    });
    let outcome: RuntimeResult;
    if (
      result.kind === "interrupt" &&
      "interrupt" in result &&
      record(result.interrupt)
    )
      outcome = {
        kind: "interrupt",
        interrupt: result.interrupt,
        sources: Array.isArray(result.sources) ? result.sources : [],
      };
    else if (result.kind === "completed" && "text" in result)
      outcome = {
        kind: "completed",
        text: String(result.text || ""),
        sources: Array.isArray(result.sources) ? result.sources : [],
        partial: "partial" in result && result.partial === true,
      };
    else throw new Error("Invalid delegated Agent result.");
    await AgentRun.update(
      effectiveRunId,
      {
        status:
          outcome.kind === "interrupt" ? "waiting_for_input" : "completed",
        completedAt: outcome.kind === "interrupt" ? null : new Date(),
        finalResponse: "text" in outcome ? outcome.text : null,
      },
      { onlyActive: true }
    );
    return outcome;
  } catch (error) {
    await AgentRun.update(
      effectiveRunId,
      {
        status: "failed",
        error: errorMessage(error),
        completedAt: new Date(),
      },
      { onlyActive: true }
    );
    throw error;
  }
}

export { invokeAgentRuntime };
