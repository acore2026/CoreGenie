import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../models/agentRun.ts", () => ({
  AgentRun: {
    isTerminal: (status) =>
      ["completed", "partial", "failed", "cancelled"].includes(status),
    get: vi.fn(),
    update: vi.fn(),
    claim: vi.fn(),
    heartbeat: vi.fn(),
    releaseLease: vi.fn(),
  },
}));
vi.mock("../../models/agentRunEvent.ts", () => ({
  AgentRunEvent: { append: vi.fn() },
}));
vi.mock("../../models/agentRunTask.ts", () => ({
  AgentRunTask: { reconcileTerminal: vi.fn() },
}));
vi.mock("../../models/agentToolExecution.ts", () => ({
  AgentToolExecution: { reconcileActive: vi.fn() },
}));
vi.mock("../../agent-system/executor.ts", () => ({
  executeAgentRun: vi.fn(),
  persistFailedAgentRun: vi.fn(),
}));
vi.mock("../../agent-system/observability.ts", () => ({
  flushLangfuse: vi.fn().mockResolvedValue(null),
}));
vi.mock("../../agent-system/checkpointer.ts", () => ({
  deleteCheckpointThread: vi.fn().mockResolvedValue(null),
}));

const { AgentRun } = await import("../../models/agentRun.ts");
const { AgentRunEvent } = await import("../../models/agentRunEvent.ts");
const { AgentRunTask } = await import("../../models/agentRunTask.ts");
const { AgentToolExecution } =
  await import("../../models/agentToolExecution.ts");
const { executeAgentRun, persistFailedAgentRun } =
  await import("../../agent-system/executor.ts");
const { AgentRunSupervisor } = await import("../../agent-system/supervisor.ts");

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

describe("AgentRunSupervisor cancellation", () => {
  let run, supervisor;
  beforeEach(() => {
    vi.clearAllMocks();
    run = {
      id: "run-1",
      status: "running",
      checkpointThreadId: "cp-1",
      configuration: {},
    };
    supervisor = new AgentRunSupervisor({ concurrency: 1 });
    AgentRun.get.mockImplementation(async () => ({ ...run }));
    AgentRun.claim.mockImplementation(async () => ({ ...run }));
    AgentRun.update.mockImplementation(
      async (_, data) => (run = { ...run, ...data })
    );
    AgentRun.releaseLease.mockResolvedValue(null);
    AgentRun.heartbeat.mockResolvedValue(true);
    AgentRunEvent.append.mockResolvedValue(null);
    AgentRunTask.reconcileTerminal.mockResolvedValue(null);
    AgentToolExecution.reconcileActive.mockResolvedValue(null);
    persistFailedAgentRun.mockImplementation(async () => {
      run = {
        ...run,
        status: "cancelled",
        finalResponse: "已下载部分资料。\n\n任务已停止。",
      };
      return {
        run,
        chatId: 42,
        partial: true,
        responseText: run.finalResponse,
        streamDelta: { delta: "\n\n任务已停止。" },
        messageParts: [],
      };
    });
  });

  it.each(["running", "queued", "waiting_for_input", "waiting_for_approval"])(
    "saves the reply without a local worker (%s)",
    async (status) => {
      run.status = status;
      run.leaseOwner = "old-container:184";
      await expect(supervisor.cancel(run.id)).resolves.toBe(true);
      expect(persistFailedAgentRun).toHaveBeenCalledWith(
        run.id,
        expect.any(Error),
        { cancelled: true }
      );
      expect(AgentRunEvent.append.mock.calls.map(([, type]) => type)).toEqual([
        "message.delta",
        "message.completed",
        "run.cancelled",
      ]);
      expect(AgentRunEvent.append).toHaveBeenCalledWith(
        run.id,
        "run.cancelled",
        {
          status: "cancelled",
          chatId: 42,
          sources: [],
        }
      );
      expect(AgentToolExecution.reconcileActive).toHaveBeenCalledWith(
        run.id,
        expect.objectContaining({ status: "cancelled" })
      );
    }
  );

  it.each(["reject", "resolve"])(
    "does not wait for a stuck worker or resave when it later %ss",
    async (outcome) => {
      const started = deferred();
      const worker = deferred();
      let signal;
      executeAgentRun.mockImplementation((_, workerSignal) => {
        signal = workerSignal;
        started.resolve();
        return worker.promise;
      });
      supervisor.enqueue(run.id);
      await started.promise;
      await expect(supervisor.cancel(run.id)).resolves.toBe(true);
      expect(signal.aborted).toBe(true);
      expect(run.status).toBe("cancelled");
      if (outcome === "reject") worker.reject(new Error("late abort"));
      else worker.resolve();
      await supervisor.queue.onIdle();
      expect(persistFailedAgentRun).toHaveBeenCalledTimes(1);
      expect(
        AgentRunEvent.append.mock.calls.filter(
          ([, type]) => type === "run.cancelled"
        )
      ).toHaveLength(1);
    }
  );

  it("shares concurrent cancellation requests and ignores later repeats", async () => {
    await expect(
      Promise.all([supervisor.cancel(run.id), supervisor.cancel(run.id)])
    ).resolves.toEqual([true, true]);
    await expect(supervisor.cancel(run.id)).resolves.toBe(false);
    expect(persistFailedAgentRun).toHaveBeenCalledTimes(1);
  });

  it("leaves the run cancellable if saving fails and allows retry", async () => {
    persistFailedAgentRun.mockRejectedValueOnce(
      new Error("database unavailable")
    );
    await expect(supervisor.cancel(run.id)).rejects.toThrow(
      "database unavailable"
    );
    expect(run.status).toBe("running");
    expect(AgentRunEvent.append).not.toHaveBeenCalled();
    await expect(supervisor.cancel(run.id)).resolves.toBe(true);
  });

  it("does not publish a cancellation if another worker finished first", async () => {
    persistFailedAgentRun.mockResolvedValueOnce(null);
    await expect(supervisor.cancel(run.id)).resolves.toBe(false);
    expect(AgentRunEvent.append).not.toHaveBeenCalled();
  });

  it("does not change an already completed run", async () => {
    run.status = "completed";
    await expect(supervisor.cancel(run.id)).resolves.toBe(false);
    expect(persistFailedAgentRun).not.toHaveBeenCalled();
  });
});
