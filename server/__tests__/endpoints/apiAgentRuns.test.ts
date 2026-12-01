import { beforeEach, describe, expect, it, vi } from "vitest";
import * as workspaceModule from "../../models/workspace.ts";
import * as workspaceThreadModule from "../../models/workspaceThread.ts";
vi.mock("../../models/workspace.ts", () => ({
  Workspace: { get: vi.fn(), accessForUser: vi.fn() },
}));
vi.mock("../../models/workspaceThread.ts", () => ({
  WorkspaceThread: { get: vi.fn() },
}));
vi.mock("../../utils/http/index.ts", () => ({
  reqBody: (request) => request.body,
  multiUserMode: (response) => Boolean(response.locals.multiUserMode),
  userFromSession: async (_request, response) => response.locals.user || null,
}));
vi.mock("../../models/agentRun.ts", () => ({
  AgentRun: {
    get: vi.fn(),
    isTerminal: vi.fn((status) =>
      ["completed", "partial", "failed", "cancelled"].includes(status)
    ),
  },
}));
vi.mock("../../models/agentRunTask.ts", () => ({
  AgentRunTask: { list: vi.fn() },
}));
vi.mock("../../models/agentRunEvidence.ts", () => ({
  AgentRunEvidence: { list: vi.fn() },
}));
vi.mock("../../models/agentRunArtifact.ts", () => ({
  AgentRunArtifact: { forRun: vi.fn() },
}));
vi.mock("../../models/agentRunEvent.ts", () => ({
  AgentRunEvent: {
    after: vi.fn(),
    latestSequence: vi.fn(),
    traceSnapshot: vi.fn(),
  },
}));
vi.mock("../../utils/prisma/index.ts", () => ({
  __esModule: true,
  default: {
    agent_tool_executions: { findMany: vi.fn() },
  },
}));
vi.mock("../../agent-system/service.ts", () => ({
  submitAgentRun: vi.fn(),
}));
vi.mock("../../agent-system/observability.ts", () => ({
  agentTraceId: vi.fn(),
}));

const { AgentRun } = await import("../../models/agentRun.ts");
const { AgentRunTask } = await import("../../models/agentRunTask.ts");
const { AgentRunEvidence } = await import("../../models/agentRunEvidence.ts");
const { AgentRunArtifact } = await import("../../models/agentRunArtifact.ts");
const { AgentRunEvent } = await import("../../models/agentRunEvent.ts");
const prisma = (await import("../../utils/prisma/index.ts")).default;
const { submitAgentRun } = await import("../../agent-system/service.ts");
const { agentTraceId } = await import("../../agent-system/observability.ts");
const { createRun, sanitizeEvaluation, snapshotRun, authorizedRun } =
  await import("../../endpoints/agentRuns.ts");

describe("public workspace run visibility", () => {
  const { Workspace } = workspaceModule;
  const { WorkspaceThread } = workspaceThreadModule;
  beforeEach(() => {
    vi.clearAllMocks();
    AgentRun.get.mockResolvedValue({
      id: "run",
      workspace_id: 1,
      thread_id: 2,
      user_id: 10,
    });
    Workspace.get.mockResolvedValue({ id: 1 });
    WorkspaceThread.get.mockResolvedValue(null);
  });
  const request = { params: { runId: "run" } };
  const response = {
    locals: { multiUserMode: true, user: { id: 7, role: "default" } },
  };
  it.each(["public_readonly", "public_collaborator", "member"])(
    "allows %s to observe, but not control another user's run",
    async (access) => {
      Workspace.accessForUser.mockResolvedValue(access);
      await expect(authorizedRun(request, response)).resolves.toMatchObject({
        id: "run",
      });
      await expect(
        authorizedRun(request, response, { requireManage: true })
      ).resolves.toBeNull();
    }
  );
  it("denies unrelated private workspace and personal default conversation reads", async () => {
    Workspace.accessForUser.mockResolvedValue(null);
    await expect(authorizedRun(request, response)).resolves.toBeNull();
    Workspace.accessForUser.mockResolvedValue("public_collaborator");
    AgentRun.get.mockResolvedValue({
      id: "run",
      workspace_id: 1,
      thread_id: null,
      user_id: 10,
    });
    await expect(authorizedRun(request, response)).resolves.toBeNull();
  });
  it("allows a public collaborator to control their own run", async () => {
    Workspace.accessForUser.mockResolvedValue("public_collaborator");
    AgentRun.get.mockResolvedValue({
      id: "run",
      workspace_id: 1,
      thread_id: 2,
      user_id: 7,
    });
    await expect(
      authorizedRun(request, response, { requireManage: true })
    ).resolves.toMatchObject({ id: "run" });
  });
  it.each(["public_collaborator", "member"])(
    "allows %s to control a shared run in an explicitly collaborative workspace",
    async (access) => {
      Workspace.get.mockResolvedValue({
        id: 1,
        accessMode: "public_collaborative",
      });
      Workspace.accessForUser.mockResolvedValue(access);
      await expect(
        authorizedRun(request, response, { requireManage: true })
      ).resolves.toMatchObject({ id: "run" });
    }
  );
});

function responseWithLocals(locals = {}) {
  const json = vi.fn();
  const response = {
    locals,
    status: vi.fn(() => ({ json })),
  };
  return { response, json };
}

describe("developer Agent runs", () => {
  beforeEach(() => vi.clearAllMocks());

  it("sanitizes bounded evaluation correlation fields", () => {
    expect(
      sanitizeEvaluation({
        evaluationId: ` eval-${"x".repeat(200)} `,
        suiteId: "runtime-v0",
        caseId: "direct-answer",
        attempt: 5000,
      })
    ).toEqual({
      evaluationId: `eval-${"x".repeat(123)}`,
      suiteId: "runtime-v0",
      caseId: "direct-answer",
      attempt: 1000,
    });
    expect(sanitizeEvaluation({})).toBeNull();
  });

  it("creates API-key evaluation runs with a forced source and correlation", async () => {
    const workspace = { id: 1, slug: "eval-space", chatMode: "automatic" };
    const thread = { id: 2, slug: "attempt-1" };
    const { response, json } = responseWithLocals({
      apiKey: { id: 9 },
      workspace,
      thread,
      multiUserMode: true,
    });
    submitAgentRun.mockResolvedValue({ id: "run-1", status: "queued" });

    await createRun(
      {
        body: {
          message: "Evaluate this",
          agentId: 3,
          evaluation: {
            evaluationId: "eval-1",
            suiteId: "suite-1",
            caseId: "case-1",
            attempt: 2,
          },
        },
      },
      response
    );

    expect(submitAgentRun).toHaveBeenCalledWith(
      expect.objectContaining({
        workspace,
        thread,
        user: null,
        agentId: 3,
        source: "evaluation",
        configuration: expect.objectContaining({
          approvalMode: "always_allow",
          evaluation: {
            evaluationId: "eval-1",
            suiteId: "suite-1",
            caseId: "case-1",
            attempt: 2,
          },
        }),
      })
    );
    expect(response.status).toHaveBeenCalledWith(202);
    expect(json).toHaveBeenCalledWith({
      run: { id: "run-1", status: "queued" },
    });
  });

  it("returns full events, artifacts, and trace correlation in API snapshots", async () => {
    const run = { id: "run-1", status: "completed" };
    AgentRun.get.mockResolvedValue(run);
    AgentRunTask.list.mockResolvedValue([{ id: "task-1" }]);
    AgentRunEvidence.list.mockResolvedValue([]);
    prisma.agent_tool_executions.findMany.mockResolvedValue([]);
    AgentRunEvent.after.mockResolvedValue([{ id: 1, type: "run.completed" }]);
    AgentRunArtifact.forRun.mockResolvedValue([{ id: "artifact-1" }]);
    AgentRunEvent.latestSequence.mockResolvedValue(1);
    agentTraceId.mockResolvedValue("trace-1");
    const { response, json } = responseWithLocals({ apiKey: { id: 9 } });

    await snapshotRun(
      { params: { runId: "run-1" }, query: { events: "full" } },
      response
    );

    expect(AgentRunEvent.after).toHaveBeenCalledWith("run-1", 0, 50_000);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        run,
        artifacts: [{ id: "artifact-1" }],
        traceId: "trace-1",
        events: [{ id: 1, type: "run.completed" }],
      })
    );
  });

  it("omits raw tool arguments and results from compact rail snapshots", async () => {
    const run = { id: "run-1", status: "completed" };
    const compactExecution = {
      id: "execution-1",
      call_id: "call-1",
      tool_id: "filesystem.read",
      status: "completed",
      result_summary: "Read one file",
    };
    AgentRun.get.mockResolvedValue(run);
    AgentRunTask.list.mockResolvedValue([]);
    AgentRunEvidence.list.mockResolvedValue([]);
    prisma.agent_tool_executions.findMany.mockResolvedValue([compactExecution]);
    AgentRunEvent.traceSnapshot.mockResolvedValue([]);
    AgentRunArtifact.forRun.mockResolvedValue([]);
    AgentRunEvent.latestSequence.mockResolvedValue(2);
    agentTraceId.mockResolvedValue("trace-1");
    const { response, json } = responseWithLocals({ apiKey: { id: 9 } });

    await snapshotRun(
      {
        params: { runId: "run-1" },
        query: { view: "rail", events: "full" },
      },
      response
    );

    const query = prisma.agent_tool_executions.findMany.mock.calls[0][0];
    expect(query.select).toEqual(
      expect.objectContaining({ result_summary: true })
    );
    expect(query.select).not.toHaveProperty("arguments");
    expect(query.select).not.toHaveProperty("result");
    expect(AgentRunEvent.traceSnapshot).toHaveBeenCalledWith("run-1");
    expect(AgentRunEvent.after).not.toHaveBeenCalled();
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ toolExecutions: [compactExecution] })
    );
  });
});
