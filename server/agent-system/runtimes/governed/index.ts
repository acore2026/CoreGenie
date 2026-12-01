import { record } from "../../message.ts";
import { runAttachments, type RuntimeResult } from "../types.ts";
import type { SharedBudget } from "../../../tools/context.ts";
import { Command, END, START, StateGraph } from "@langchain/langgraph";
import { recursionLimitFor } from "../../executionLimits.ts";
import { getCheckpointer } from "../../checkpointer.ts";
import { consumeGraphStream } from "../stream.ts";
import * as types from "./types.ts";
import { createPrepareContextNode } from "./nodes/prepareContext.ts";
import {
  createControllerNode,
  createRequestInputNode,
} from "./nodes/controller.ts";
import {
  createDispatchRouter,
  createScheduleNode,
  createWorkerNode,
} from "./nodes/worker.ts";
import {
  afterReview,
  createApplyRevisionNode,
  createReviewNode,
  createSynthesizeNode,
} from "./nodes/reviewAndSynthesize.ts";

type GovernedContext = import("./types.ts").GovernedContext;
type GovernedStateValue = import("./types.ts").GovernedStateValue;

async function createGovernedGraph(context: GovernedContext) {
  const { run, agent } = context;
  const basePrompt =
    (typeof run.runtimeSnapshot?.systemPrompt === "string"
      ? run.runtimeSnapshot.systemPrompt
      : null) ||
    agent.systemPrompt ||
    "";
  const sharedBudget: SharedBudget = context.budget || {
    calls: 0,
    subagentCalls: 0,
    actionTail: Promise.resolve(),
    operationCounts: new Map(),
  };
  if (!sharedBudget.activatedSkills) sharedBudget.activatedSkills = new Map();
  const activatedSkillScope =
    context.activatedSkillScope || sharedBudget.activatedSkills;

  const prepareContext = createPrepareContextNode(context);
  const controller = createControllerNode(context, {
    basePrompt,
    sharedBudget,
    activatedSkillScope,
  });
  const requestInput = createRequestInputNode(context);
  const schedule = createScheduleNode(context);
  const dispatch = createDispatchRouter();
  const worker = createWorkerNode(context, {
    basePrompt,
    sharedBudget,
    activatedSkillScope,
  });
  const review = createReviewNode(context, { basePrompt });
  const applyRevision = createApplyRevisionNode(context);
  const synthesize = createSynthesizeNode(context, { basePrompt });

  const routeControl = (state: GovernedStateValue) => {
    const kind = state.control?.kind as string | undefined;
    if (kind === "input") return "request_input";
    if (kind && ["skill_activated", "retry_planning"].includes(kind))
      return "controller";
    if (kind === "plan") return "schedule";
    return END;
  };

  return new StateGraph(types.GovernedState)
    .addNode("prepare_context", prepareContext)
    .addNode("controller", controller)
    .addNode("request_input", requestInput)
    .addNode("schedule", schedule)
    .addNode("worker", worker)
    .addNode("review_results", review)
    .addNode("apply_revision", applyRevision)
    .addNode("synthesize", synthesize)
    .addEdge(START, "prepare_context")
    .addEdge("prepare_context", "controller")
    .addConditionalEdges("controller", routeControl)
    .addEdge("request_input", "controller")
    .addConditionalEdges("schedule", dispatch)
    .addEdge("worker", "schedule")
    .addConditionalEdges("review_results", afterReview)
    .addEdge("apply_revision", "schedule")
    .addEdge("synthesize", END)
    .compile({ checkpointer: await getCheckpointer() });
}

async function executeSegment(
  context: GovernedContext
): Promise<RuntimeResult> {
  const { run, history, signal, runnableConfig } = context;
  const graph = await createGovernedGraph(context);
  const resume = run.configuration?.resume || null;
  const graphInput = run.configuration?.recover
    ? null
    : resume
      ? new Command<unknown, Record<string, unknown>, never>({ resume })
      : {
          request: run.prompt,
          history,
          attachments: runAttachments(run.attachments),
          controllerAttachments: [],
          reviewRound: 0,
          taskResults: [],
          evidence: [],
          contextItems: [],
          activatedSkills: context.inheritedSkills || [],
          planningFeedback: "",
          planningAttempts: 0,
        };
  const graphRun = await graph.stream(graphInput, {
    ...runnableConfig,
    streamMode: ["values"],
    configurable: { thread_id: run.checkpointThreadId },
    recursionLimit: recursionLimitFor(run, 800),
    maxConcurrency: types.DEFAULTS.maxConcurrency,
    signal,
  });
  const finalState = await consumeGraphStream(graphRun, async () => {});
  const pendingInterrupt = Array.isArray(finalState?.__interrupt__)
    ? finalState.__interrupt__[0]?.value
    : null;
  if (pendingInterrupt)
    return { kind: "interrupt", interrupt: pendingInterrupt, sources: [] };
  return {
    kind: "completed",
    text:
      typeof finalState?.finalResponse === "string"
        ? finalState.finalResponse
        : "",
    sources: Array.isArray(finalState?.sources) ? finalState.sources : [],
    partial:
      record(finalState?.review) && finalState.review.status === "partial",
  };
}

export { DEFAULTS, GovernedState, mergeById, taskSchema } from "./types.ts";
export * from "./grounding.ts";
export * from "./workflows.ts";
export * from "./planning.ts";
export { createGovernedGraph, executeSegment };
