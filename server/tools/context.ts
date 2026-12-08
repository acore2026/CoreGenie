import { executionLimitsDisabled } from "../agent-system/executionLimits.ts";
import type { AgentSubmission } from "../agent-system/submission.ts";
import type { AgentRun } from "../models/agentRun.ts";
import type { agentSnapshot } from "../agent-system/runtimeSnapshot.ts";
import type { resolveAvailableSkill } from "../agent-skills/registry.ts";
import type { users } from "@prisma/client";
export type ToolRun = NonNullable<Awaited<ReturnType<typeof AgentRun.get>>>;
type Skill = NonNullable<Awaited<ReturnType<typeof resolveAvailableSkill>>>;
export interface ToolResult {
  ok: boolean;
  code: string;
  summary: string;
  data?: unknown;
  retryable?: boolean;
  countsTowardFailureFamily?: boolean;
  blocksCapability?: boolean;
  artifactIds?: string[];
  evidenceIds?: string[];
  [key: string]: unknown;
}
export interface OperationExecution {
  status: string;
  result: unknown;
  retryable?: boolean | null;
}
export interface Budget {
  calls: number;
  subagentCalls: number;
  actionTail: Promise<void>;
  operationCounts: Map<string, number>;
  operationStreaks: Map<string, { key: string; count: number }>;
  operationResults: Map<string, OperationExecution>;
  operationTails: Map<string, Promise<void>>;
  failureFamilyCounts: Map<string, number>;
  capabilityBlocks: Map<string, ToolResult>;
  activatedSkills: Map<string, Skill>;
}
export type SharedBudget = Partial<Budget> &
  Pick<Budget, "calls" | "subagentCalls">;
interface Options {
  run: ToolRun;
  workspace: AgentSubmission["workspace"];
  user?: Pick<users, "id" | "username"> | null;
  agent: Omit<ReturnType<typeof agentSnapshot>, "skills"> & {
    skills?: {
      id: number;
      name: string;
      description?: string;
      revision?: string | null;
    }[];
    runtimeKey?: string;
    runtimeConfig?: Record<string, unknown>;
  };
  emit: (event: string, payload?: Record<string, unknown>) => Promise<void>;
  signal?: AbortSignal;
  approvalMode?: string;
  budget?: SharedBudget | null;
  depth?: number;
  maxLocalToolCalls?: number | null;
  taskId?: string | null;
  taskTitle?: string | null;
  visibleToolIds?: Iterable<string> | null;
  maxConsecutiveNoProgress?: number;
  onNoProgress?: ((error: Error) => void) | null;
  activatedSkillScope?: Map<string, Skill> | null;
}
function initializeBudget(input: SharedBudget): Budget {
  return Object.assign(input, {
    actionTail: input.actionTail ?? Promise.resolve(),
    operationCounts: input.operationCounts ?? new Map<string, number>(),
    operationStreaks: input.operationStreaks ?? new Map(),
    operationResults:
      input.operationResults ?? new Map<string, OperationExecution>(),
    operationTails: input.operationTails ?? new Map<string, Promise<void>>(),
    failureFamilyCounts: input.failureFamilyCounts ?? new Map<string, number>(),
    capabilityBlocks: input.capabilityBlocks ?? new Map<string, ToolResult>(),
    activatedSkills: input.activatedSkills ?? new Map<string, Skill>(),
  });
}
class AgentToolContext {
  readonly run: ToolRun;
  readonly workspace: Options["workspace"];
  readonly user: Options["user"];
  readonly agent: Options["agent"];
  readonly emit: Options["emit"];
  readonly signal?: AbortSignal;
  readonly approvalMode: string;
  readonly depth: number;
  readonly taskId: string | null;
  readonly taskTitle: string | null;
  readonly visibleToolIds: Set<string> | null;
  readonly maxConsecutiveNoProgress: number;
  readonly onNoProgress: Options["onNoProgress"];
  consecutiveNoProgress = 0;
  toolCalls = 0;
  readonly executionLimitsDisabled: boolean;
  readonly maxToolCalls: number | null;
  readonly maxLocalToolCalls: number | null;
  readonly budget: Budget;
  readonly activatedSkillScope: Map<string, Skill>;
  constructor({
    run,
    workspace,
    user,
    agent,
    emit,
    signal,
    approvalMode = "always_allow",
    budget = null,
    depth = 0,
    maxLocalToolCalls = null,
    taskId = null,
    taskTitle = null,
    visibleToolIds = null,
    maxConsecutiveNoProgress = 8,
    onNoProgress = null,
    activatedSkillScope = null,
  }: Options) {
    this.run = run;
    this.workspace = workspace;
    this.user = user;
    this.agent = agent;
    this.emit = emit;
    this.signal = signal;
    this.approvalMode = approvalMode || "always_allow";
    this.depth = depth;
    this.taskId = taskId;
    this.taskTitle = taskTitle;
    this.visibleToolIds = visibleToolIds ? new Set(visibleToolIds) : null;
    this.maxConsecutiveNoProgress = Math.max(
      1,
      Number(maxConsecutiveNoProgress) || 8
    );
    this.onNoProgress = onNoProgress;

    this.executionLimitsDisabled = executionLimitsDisabled(run);
    this.maxToolCalls = this.executionLimitsDisabled
      ? null
      : Math.min(Number(run.configuration?.maxToolCalls) || 10_000, 10_000);
    this.maxLocalToolCalls = this.executionLimitsDisabled
      ? null
      : maxLocalToolCalls || this.maxToolCalls;
    this.budget = initializeBudget(budget || { calls: 0, subagentCalls: 0 });
    this.activatedSkillScope =
      activatedSkillScope || this.budget.activatedSkills;
  }

  consumeToolCall() {
    this.toolCalls += 1;
    this.budget.calls += 1;
    if (
      this.maxLocalToolCalls !== null &&
      this.toolCalls > this.maxLocalToolCalls
    )
      throw new Error(
        `Agent tool-call budget (${this.maxLocalToolCalls}) exhausted.`
      );
    if (this.maxToolCalls !== null && this.budget.calls > this.maxToolCalls)
      throw new Error(
        `Agent tool-call budget (${this.maxToolCalls}) exhausted.`
      );
    if (this.signal?.aborted) throw new Error("Agent run was cancelled.");
    return this.toolCalls;
  }

  operationCount(operationKey: string) {
    return Number(
      this.budget.operationCounts.get(this.operationBudgetKey(operationKey)) ||
        0
    );
  }

  recordOperation(operationKey: string) {
    const count = this.operationCount(operationKey) + 1;
    this.budget.operationCounts.set(
      this.operationBudgetKey(operationKey),
      count
    );
    return count;
  }

  recordConsecutiveOperation(key: string) {
    const scope = this.taskId || "run";
    const previous = this.budget.operationStreaks.get(scope);
    const count = previous?.key === key ? previous.count + 1 : 1;
    this.budget.operationStreaks.set(scope, { key, count });
    return count;
  }

  operationBudgetKey(operationKey: string) {
    return `${this.taskId || "run"}:${operationKey}`;
  }

  operationResult(operationKey: string) {
    return (
      this.budget.operationResults.get(this.operationBudgetKey(operationKey)) ||
      null
    );
  }

  rememberOperationResult(operationKey: string, execution: OperationExecution) {
    this.budget.operationResults.set(
      this.operationBudgetKey(operationKey),
      execution
    );
  }

  async runOperation<T>(
    operationKey: string,
    operation: (queued: boolean) => Promise<T>
  ) {
    const budgetKey = this.operationBudgetKey(operationKey);
    const previous = this.budget.operationTails.get(budgetKey);
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.budget.operationTails.set(budgetKey, current);
    await previous;
    try {
      return await operation(previous !== undefined);
    } finally {
      release();
      if (this.budget.operationTails.get(budgetKey) === current) {
        this.budget.operationTails.delete(budgetKey);
        this.budget.operationResults.delete(budgetKey);
      }
    }
  }

  recordProgress() {
    this.consecutiveNoProgress = 0;
  }

  recordNoProgress(result: unknown = {}) {
    this.consecutiveNoProgress += 1;
    if (this.consecutiveNoProgress < this.maxConsecutiveNoProgress)
      return this.consecutiveNoProgress;
    const error = new Error(
      `任务连续 ${this.consecutiveNoProgress} 次没有获得新结果，已停止当前步骤。`
    );
    error.name = "TaskNoProgressError";
    Object.assign(error, {
      code: "TASK_NO_PROGRESS",
      retryable: false,
      lastResult: result,
    });
    if (typeof this.onNoProgress === "function") this.onNoProgress(error);
    throw error;
  }

  failureFamilyCount(familyKey: string) {
    return Number(this.budget.failureFamilyCounts.get(familyKey) || 0);
  }

  recordFailureFamily(familyKey: string) {
    if (!familyKey) return 0;
    const count = this.failureFamilyCount(familyKey) + 1;
    this.budget.failureFamilyCounts.set(familyKey, count);
    return count;
  }

  clearFailureFamily(familyKey: string) {
    if (familyKey) this.budget.failureFamilyCounts.delete(familyKey);
  }

  capabilityBlock(scope: string | null) {
    if (!scope) return null;
    return this.budget.capabilityBlocks.get(scope) || null;
  }

  blockCapability(scope: string, failure: ToolResult) {
    if (!scope) return;
    this.budget.capabilityBlocks.set(scope, failure);
  }

  activateSkill(skill: Skill) {
    this.activatedSkillScope.set(skill.name, skill);
  }

  activatedSkill(name: string) {
    return this.activatedSkillScope.get(String(name || "")) || null;
  }

  activatedSkills() {
    return [...this.activatedSkillScope.values()];
  }

  async runAction<T>(operation: () => Promise<T> | T) {
    const previous = this.budget.actionTail;
    let release!: () => void;
    this.budget.actionTail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await operation();
    } finally {
      release();
    }
  }
}

export { AgentToolContext };
