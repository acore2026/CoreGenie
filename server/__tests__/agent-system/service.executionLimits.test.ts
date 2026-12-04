import { beforeEach, describe, expect, it, vi } from "vitest";

const mockCreate = vi.fn();
const mockAppend = vi.fn();
const mockEnqueue = vi.fn();

vi.mock("../../models/threadLifecycle.ts", () => ({
  acceptThreadSubmission: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../models/agentRun.ts", () => ({
  AgentRun: {
    activeForConversation: vi.fn().mockResolvedValue(null),
    create: (...args) => mockCreate(...args),
  },
}));
vi.mock("../../models/agentRunEvent.ts", () => ({
  AgentRunEvent: { append: (...args) => mockAppend(...args) },
}));
vi.mock("../../agent-system/supervisor.ts", () => ({
  agentRunSupervisor: { enqueue: (...args) => mockEnqueue(...args) },
}));
vi.mock("../../resources/agents.ts", () => ({
  resolveAgent: vi.fn().mockResolvedValue({ id: 6 }),
}));
vi.mock("../../agent-system/runtimeSnapshot.ts", () => ({
  createRuntimeSnapshot: vi.fn().mockResolvedValue({
    runtimeKey: "governed-agent",
    runtimeVersion: 1,
    runtimeSnapshot: {},
  }),
}));
vi.mock("../../agent-system/concurrency.ts", () => ({
  agentMaxConcurrency: vi.fn().mockReturnValue(6),
}));
vi.mock("../../models/systemSettings.ts", () => ({
  SystemSettings: {
    agentExecutionLimitsDisabled: vi.fn().mockResolvedValue(true),
    agentSkillToolRestrictionsEnabled: vi.fn().mockResolvedValue(false),
    agentContextCompactionEnabled: vi.fn().mockResolvedValue(false),
  },
}));

const { submitAgentRun } = await import("../../agent-system/service.ts");
const { resolveAgent } = await import("../../resources/agents.ts");
const { SystemSettings } = await import("../../models/systemSettings.ts");
const { acceptThreadSubmission } =
  await import("../../models/threadLifecycle.ts");

describe("submitAgentRun execution limit override", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCreate.mockImplementation(async (input) => ({ id: "run-1", ...input }));
  });

  it("pins the builder across submissions and rejects a different agent before enqueue", async () => {
    const options = {
      workspace: { id: 7, pinnedAgentId: 6 },
      prompt: "构建工具",
    };
    await expect(
      submitAgentRun({ ...options, agentId: 12 })
    ).rejects.toMatchObject({ code: "WORKSPACE_AGENT_LOCKED" });
    expect(mockCreate).not.toHaveBeenCalled();
    await submitAgentRun(options);
    expect(resolveAgent).toHaveBeenCalledWith(6, true);
    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: 6 })
    );
  });

  it("stores an unlimited execution snapshot for new runs", async () => {
    await submitAgentRun({
      workspace: { id: 7, chatMode: "automatic" },
      thread: { id: 104 },
      user: { id: 2 },
      prompt: "分析 KI#22",
      source: "workspace",
      configuration: { approvalMode: "always_allow" },
    });

    expect(acceptThreadSubmission).toHaveBeenCalledWith(104);
    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        configuration: expect.objectContaining({
          disableExecutionLimits: true,
          enforceSkillToolRestrictions: false,
          maxRuntimeMs: null,
          maxModelCallsPerTask: null,
          maxToolCalls: null,
        }),
        policySnapshot: expect.objectContaining({
          disableExecutionLimits: true,
          enforceSkillToolRestrictions: false,
          maxRuntimeMs: null,
          maxTaskModelCalls: null,
          maxTaskToolCalls: null,
          maxToolCalls: null,
        }),
      })
    );
  });

  it("always allows tools even when a caller requests approval prompts", async () => {
    await submitAgentRun({
      workspace: { id: 7, chatMode: "automatic" },
      thread: { id: 106 },
      user: { id: 2 },
      prompt: "分析 KI#22",
      source: "workspace",
      configuration: { approvalMode: "ask" },
    });

    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        configuration: expect.objectContaining({
          approvalMode: "always_allow",
        }),
        policySnapshot: expect.objectContaining({
          approvalMode: "always_allow",
        }),
      })
    );
  });

  it.each([
    [
      {},
      {
        maxRuntimeMs: 14_400_000,
        maxModelCallsPerTask: 80,
        maxToolCalls: 10_000,
      },
    ],
    [
      { maxRuntimeMs: 600_000, maxModelCallsPerTask: 12, maxToolCalls: 50 },
      { maxRuntimeMs: 600_000, maxModelCallsPerTask: 12, maxToolCalls: 50 },
    ],
    [
      {
        maxRuntimeMs: 100_000_000,
        maxModelCallsPerTask: 999,
        maxToolCalls: 99_999,
      },
      {
        maxRuntimeMs: 86_400_000,
        maxModelCallsPerTask: 500,
        maxToolCalls: 10_000,
      },
    ],
  ])(
    "uses generous defaults while respecting explicit budgets",
    async (configuration, expected) => {
      SystemSettings.agentExecutionLimitsDisabled.mockResolvedValueOnce(false);
      await submitAgentRun({
        workspace: { id: 7 },
        prompt: "分析提案",
        configuration,
      });
      expect(mockCreate.mock.calls[0][0].configuration).toMatchObject(expected);
    }
  );

  it("allows a single-context Agent to disable only the model call limit", async () => {
    SystemSettings.agentExecutionLimitsDisabled.mockResolvedValueOnce(false);
    resolveAgent.mockResolvedValueOnce({
      id: 9,
      runtimeConfig: {
        maxRuntimeMs: 3_600_000,
        disableModelCallLimit: true,
      },
    });

    await submitAgentRun({
      workspace: { id: 7, chatMode: "automatic" },
      thread: { id: 105 },
      user: { id: 2 },
      agentId: 9,
      prompt: "分析 KI#22",
      source: "workspace",
      configuration: { approvalMode: "always_allow" },
    });

    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        configuration: expect.objectContaining({
          disableExecutionLimits: false,
          disableModelCallLimit: true,
          maxRuntimeMs: 3_600_000,
          maxModelCallsPerTask: null,
        }),
        policySnapshot: expect.objectContaining({
          disableExecutionLimits: false,
          disableModelCallLimit: true,
          maxRuntimeMs: 3_600_000,
          maxTaskModelCalls: null,
        }),
      })
    );
  });
});

describe("context-compaction setting snapshots", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCreate.mockImplementation(async (input) => ({ id: "run-1", ...input }));
  });
  it("honors an explicitly disabled system setting even when a caller asks to enable it", async () => {
    SystemSettings.agentContextCompactionEnabled.mockResolvedValueOnce(false);
    await submitAgentRun({
      workspace: { id: 7 },
      prompt: "test",
      configuration: { contextCompactionEnabled: true },
    });
    expect(
      mockCreate.mock.calls.at(-1)[0].configuration.contextCompactionEnabled
    ).toBe(false);
    expect(
      mockCreate.mock.calls.at(-1)[0].policySnapshot.contextCompactionEnabled
    ).toBe(false);
  });

  it("copies the saved setting into a new run independently of execution limits", async () => {
    SystemSettings.agentContextCompactionEnabled.mockResolvedValueOnce(true);
    SystemSettings.agentExecutionLimitsDisabled.mockResolvedValueOnce(true);
    await submitAgentRun({
      workspace: { id: 7 },
      prompt: "test",
      configuration: { contextCompactionEnabled: false },
    });
    expect(
      mockCreate.mock.calls.at(-1)[0].configuration.contextCompactionEnabled
    ).toBe(true);
    expect(
      mockCreate.mock.calls.at(-1)[0].policySnapshot.contextCompactionEnabled
    ).toBe(true);
  });
});
