import type { AgentSubmission, FollowOptions, RunEvent } from "./submission.ts";
import { record } from "./message.ts";
import { AgentRun } from "../models/agentRun.ts";
import { AgentRunEvent } from "../models/agentRunEvent.ts";
import { agentRunSupervisor } from "./supervisor.ts";
import { resolveAgent } from "../resources/agents.ts";
import { createRuntimeSnapshot } from "./runtimeSnapshot.ts";
import { agentMaxConcurrency } from "./concurrency.ts";
import { SystemSettings } from "../models/systemSettings.ts";
import { acceptThreadSubmission } from "../models/threadLifecycle.ts";

const DEFAULT_TIMEOUT_MS = 24 * 60 * 60 * 1_000;
const DEFAULT_AGENT_RUN_MS = 4 * 60 * 60 * 1_000;

function delay(milliseconds: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    function abort() {
      clearTimeout(timer);
      reject(signal?.reason || new Error("Agent run aborted."));
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, milliseconds);
    if (signal?.aborted) abort();
    else signal?.addEventListener("abort", abort, { once: true });
  });
}

/** @param {import("./submission.ts").AgentSubmission} options */
async function submitAgentRun({
  workspace,
  thread = null,
  user = null,
  agentId = null,
  source = "api",
  mode = null,
  prompt,
  attachments = [],
  configuration = {},
}: AgentSubmission) {
  if (!workspace?.id) throw new Error("A workspace is required.");
  if (!String(prompt || "").trim()) throw new Error("A prompt is required.");
  const active = await AgentRun.activeForConversation({
    workspaceId: workspace.id,
    threadId: thread?.id || null,
    userId: user?.id || null,
  });
  if (active) {
    const error = new Error(
      "This conversation already has an active Agent run."
    );
    throw Object.assign(error, { code: "AGENT_RUN_ACTIVE", run: active });
  }
  const approvalMode = "always_allow";
  const pinned = workspace.pinnedAgentId;
  if (pinned && agentId && agentId !== pinned)
    throw Object.assign(new Error("此工作区只能使用工具应用构建助手。"), {
      code: "WORKSPACE_AGENT_LOCKED",
    });
  const agent = pinned
    ? await resolveAgent(pinned, true)
    : await resolveAgent(agentId);
  if (!agent) throw new Error("No enabled Agent is configured.");
  const requestedMaxRuntimeMs =
    Number(configuration.maxRuntimeMs) ||
    Number(agent.runtimeConfig?.maxRuntimeMs) ||
    DEFAULT_AGENT_RUN_MS;
  const requestedMaxModelCalls =
    Number(configuration.maxModelCallsPerTask) ||
    Number(agent.runtimeConfig?.maxModelCallsPerTask) ||
    80;
  const disableExecutionLimits =
    await SystemSettings.agentExecutionLimitsDisabled();
  const enforceSkillToolRestrictions =
    await SystemSettings.agentSkillToolRestrictionsEnabled();
  const contextCompactionEnabled =
    await SystemSettings.agentContextCompactionEnabled();
  const disableModelCallLimit =
    disableExecutionLimits ||
    agent.runtimeConfig?.disableModelCallLimit === true;
  const snapshot = await createRuntimeSnapshot({
    agent,
    workspace,
    user,
    configuration,
  });
  await acceptThreadSubmission(thread?.id ?? null);
  const run = await AgentRun.create({
    workspaceId: workspace.id,
    threadId: thread?.id || null,
    userId: user?.id || null,
    agentId: agent.id,
    source,
    mode: mode || workspace.chatMode || "automatic",
    prompt: String(prompt),
    attachments,
    configuration: {
      ...configuration,
      conversationId: thread?.slug || null,
      approvalMode,
      disableExecutionLimits,
      disableModelCallLimit,
      enforceSkillToolRestrictions,
      contextCompactionEnabled,
      maxRuntimeMs: disableExecutionLimits
        ? null
        : Math.min(
            Math.max(requestedMaxRuntimeMs, 60_000),
            24 * 60 * 60 * 1_000
          ),
      maxModelCallsPerTask: disableModelCallLimit
        ? null
        : Math.min(Math.max(requestedMaxModelCalls, 1), 500),
      maxToolCalls: disableExecutionLimits
        ? null
        : Math.min(Number(configuration.maxToolCalls) || 10_000, 10_000),
    },
    policySnapshot: {
      approvalMode,
      disableExecutionLimits,
      disableModelCallLimit,
      enforceSkillToolRestrictions,
      contextCompactionEnabled,
      maxToolCalls: disableExecutionLimits
        ? null
        : Math.min(Number(configuration.maxToolCalls) || 10_000, 10_000),
      maxTasks: 24,
      maxConcurrency: agentMaxConcurrency(),
      maxReviewRounds: 1,
      maxTaskToolCalls: disableExecutionLimits ? null : 200,
      maxTaskModelCalls: disableModelCallLimit
        ? null
        : Math.min(Math.max(requestedMaxModelCalls, 1), 500),
      maxRuntimeMs: disableExecutionLimits
        ? null
        : Math.min(
            Math.max(requestedMaxRuntimeMs, 60_000),
            24 * 60 * 60 * 1_000
          ),
    },
    ...snapshot,
  });
  if (!run) throw new Error("Failed to create Agent run.");
  await AgentRunEvent.append(run.id, "run.queued", { status: "queued" });
  agentRunSupervisor.enqueue(run.id);
  return run;
}

async function followAgentRun(
  runId: string,
  {
    after = 0,
    onEvent,
    signal,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  }: FollowOptions = {}
) {
  let cursor = Number(after) || 0;
  const startedAt = Date.now();
  while (true) {
    if (signal?.aborted) throw signal.reason || new Error("Agent run aborted.");
    for (const event of await AgentRunEvent.after(runId, cursor, 1_000)) {
      cursor = event.id;
      if (onEvent) await onEvent(event);
    }
    const run = await AgentRun.get(runId);
    if (!run) throw new Error("Agent run not found.");
    if (AgentRun.isTerminal(run.status)) return run;
    if (["waiting_for_input", "waiting_for_approval"].includes(run.status))
      return run;
    if (Date.now() - startedAt > timeoutMs) {
      await agentRunSupervisor.cancel(run.id);
      throw new Error("Agent run timed out.");
    }
    await delay(50, signal);
  }
}

/**
 * @param {import("./submission.ts").AgentSubmission} options
 * @param {import("./submission.ts").FollowOptions} followOptions
 */
async function runAgentToCompletion(
  options: AgentSubmission,
  followOptions: FollowOptions = {}
) {
  const run = await submitAgentRun(options);
  const events: RunEvent[] = [];
  const terminal = await followAgentRun(run.id, {
    ...followOptions,
    onEvent: async (event) => {
      events.push(event);
      if (followOptions.onEvent) await followOptions.onEvent(event);
    },
  });
  if (!["completed", "partial"].includes(terminal.status)) {
    if (["waiting_for_input", "waiting_for_approval"].includes(terminal.status))
      throw new Error(
        "This request requires interactive input and cannot finish in this channel."
      );
    throw new Error(terminal.error || `Agent run ${terminal.status}.`);
  }
  const completed = events
    .filter((event) => ["run.completed", "run.partial"].includes(event.type))
    .at(-1);
  const payload = record(completed?.payload) ? completed.payload : {};
  return {
    run: terminal,
    events,
    textResponse: terminal.finalResponse || "",
    sources: Array.isArray(payload.sources) ? payload.sources : [],
    chatId: typeof payload.chatId === "number" ? payload.chatId : null,
  };
}

export {
  DEFAULT_TIMEOUT_MS,
  submitAgentRun,
  followAgentRun,
  runAgentToCompletion,
};
