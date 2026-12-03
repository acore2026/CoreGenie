import {
  runAttachments,
  type RuntimeContext,
  type RuntimeResult,
} from "./types.ts";
import { record } from "../message.ts";
import { AgentToolExecution } from "../../models/agentToolExecution.ts";
import { resolveAvailableSkill } from "../../agent-skills/registry.ts";
import { Command } from "@langchain/langgraph";
import { buildAgentGraph } from "../graph.ts";
import { finalText, userContent } from "../message.ts";
import { retrieveWorkspaceContext } from "../../tools/rag.ts";
import { withRetrieverTrace } from "../observability.ts";
import { consumeGraphStream } from "./stream.ts";
import {
  activatedSkillsPrompt,
  activatedSkillSnapshot,
  restoreActivatedSkills,
  mergeActivatedSkills,
} from "../activatedSkills.ts";
import { recursionLimitFor } from "../executionLimits.ts";

async function executeSegment({
  run,
  workspace,
  user,
  agent,
  history = [],
  emit,
  signal,
  runnableConfig,
  onToken,
  onAssistantTurn,
  budget = null,
  activatedSkillScope = null,
  inheritedSkills = [],
  depth = 0,
  maxLocalToolCalls = null,
}: RuntimeContext): Promise<RuntimeResult> {
  const sharedBudget = budget || {
    calls: 0,
    subagentCalls: 0,
    actionTail: Promise.resolve(),
  };
  const skillScope =
    activatedSkillScope || sharedBudget.activatedSkills || new Map();
  await restoreActivatedSkills(
    inheritedSkills,
    workspace,
    skillScope,
    user?.id ?? run?.user_id
  );
  // LangGraph resumes messages and tool calls, but the tool context is rebuilt.
  // Rehydrate this run's own activations before a replay can reuse tool results.
  const resumedSkills = [];
  if (run.configuration?.resume || run.configuration?.recover) {
    for (const name of await AgentToolExecution.activatedSkillNames(run.id)) {
      const skill = await resolveAvailableSkill(
        agent,
        workspace,
        name,
        user?.id ?? run.user_id
      );
      if (!skill)
        throw new Error(
          `已激活的 Skill ${name} 当前不可用，无法恢复此次运行。`
        );
      skillScope.set(name, skill);
      resumedSkills.push(activatedSkillSnapshot(skill));
    }
  }
  const inheritedSkillContext = activatedSkillsPrompt(
    mergeActivatedSkills(inheritedSkills, resumedSkills)
  );
  let sources: unknown[] = [];
  let retrievedContext: string[] = [];
  if (["query", "chat"].includes(run.mode)) {
    const retrieved = await withRetrieverTrace(
      "retrieve-workspace-context",
      { query: run.prompt, workspaceId: workspace.id },
      () =>
        retrieveWorkspaceContext({
          workspace,
          user,
          thread: run.thread_id ? { id: run.thread_id } : null,
          query: run.prompt,
        })
    );
    retrievedContext = retrieved
      .map(
        (entry: Awaited<ReturnType<typeof retrieveWorkspaceContext>>[number]) =>
          entry.text
      )
      .filter(Boolean);
    sources = retrieved
      .map(
        (entry: Awaited<ReturnType<typeof retrieveWorkspaceContext>>[number]) =>
          entry.source
      )
      .filter(Boolean);
    await emit("context.rag.recalled", {
      count: retrievedContext.length,
      sources,
    });
  }

  if (run.mode === "query" && retrievedContext.length === 0) {
    const text =
      workspace.queryRefusalResponse ||
      "There is no relevant information in this workspace to answer your query.";
    await onAssistantTurn?.({ turnId: "turn-1" });
    await onToken(text, { turnId: "turn-1" });
    return { kind: "completed", text, sources: [] };
  }

  const graph = await buildAgentGraph({
    run,
    workspace,
    user,
    agent,
    emit,
    signal,
    budget: sharedBudget,
    activatedSkillScope: skillScope,
    depth,
    maxLocalToolCalls,
    systemPromptOverride: [
      record(run.runtimeSnapshot) ? run.runtimeSnapshot.systemPrompt : null,
      inheritedSkillContext || null,
    ]
      .filter(Boolean)
      .join("\n\n"),
  });
  const resume = run.configuration?.resume || null;
  const graphInput = run.configuration?.recover
    ? null
    : resume
      ? new Command({ resume })
      : {
          messages: [
            ...history,
            {
              role: "user",
              content: userContent(
                retrievedContext.length
                  ? `${run.prompt}\n\n<retrieved_context>\n${retrievedContext
                      .map(
                        (text, index) =>
                          `<document index="${index + 1}">\n${text}\n</document>`
                      )
                      .join("\n")}\n</retrieved_context>`
                  : run.prompt,
                runAttachments(run.attachments)
              ),
            },
          ],
        };
  let streamedText = "";
  let currentTurnId: string | null = null;
  const graphRun = await graph.stream(graphInput, {
    ...runnableConfig,
    streamMode: ["messages", "values"],
    configurable: { thread_id: run.checkpointThreadId },
    recursionLimit: recursionLimitFor(
      run,
      Math.min(
        (Number(run.configuration?.maxToolCalls) || 10_000) * 2 + 100,
        22_000
      )
    ),
    signal,
  });
  const finalState = await consumeGraphStream(
    graphRun,
    async (token, { turnId }) => {
      if (currentTurnId && currentTurnId !== turnId)
        streamedText += streamedText.endsWith("\n") ? "\n" : "\n\n";
      currentTurnId = turnId || currentTurnId;
      streamedText += token;
      await onToken(token, { turnId });
    },
    {
      onTurnStart: async ({ turnId }) => {
        await onAssistantTurn?.({ turnId });
      },
    }
  );
  const pendingInterrupt = Array.isArray(finalState?.__interrupt__)
    ? finalState.__interrupt__[0]?.value
    : null;
  if (pendingInterrupt)
    return { kind: "interrupt", interrupt: pendingInterrupt, sources };
  return {
    kind: "completed",
    text: streamedText || finalText(finalState),
    sources,
  };
}

export { executeSegment };
