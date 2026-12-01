import { beforeEach, expect, it, vi } from "vitest";

vi.mock("langchain", () => ({
  createAgent: vi.fn((options) => options),
  modelCallLimitMiddleware: vi.fn(() => ({ name: "limits" })),
  humanInTheLoopMiddleware: vi.fn(),
}));
vi.mock("../../resources/models.ts", () => ({
  createChatModel: vi.fn(() => ({ id: "model" })),
  selectedProvider: vi.fn(() => "openai"),
}));
vi.mock("../../resources/prompts.ts", () => ({
  composeAgentPrompt: vi.fn(async () => "system instructions"),
}));
vi.mock("../../resources/agents.ts", () => ({
  agentListForPrompt: vi.fn(async () => []),
}));
vi.mock("../../tools/index.ts", () => ({
  toolsForAgent: vi.fn(async () => []),
  visibleToolDescriptorsForAgent: vi.fn(() => []),
}));
vi.mock("../../tools/context.ts", () => ({
  AgentToolContext: class {
    constructor() {
      this.approvalMode = "always_allow";
    }
  },
}));
vi.mock("../../agent-system/checkpointer.ts", () => ({
  getCheckpointer: vi.fn(async () => ({})),
}));
vi.mock("../../models/agentSkillWhitelist.ts", () => ({
  AgentSkillWhitelist: {},
}));
vi.mock("../../agent-skills/registry.ts", () => ({
  skillCatalogPrompt: vi.fn(async () => ""),
}));
vi.mock("../../agent-system/contextCompaction.ts", () => ({
  contextCompactionMiddleware: vi.fn(() => ({ name: "ContextCompaction" })),
  SUMMARY_TOKENS: 4000,
}));
const { buildAgentGraph } = await import("../../agent-system/graph.ts");
const { contextCompactionMiddleware } =
  await import("../../agent-system/contextCompaction.ts");
const { createChatModel } = await import("../../resources/models.ts");
beforeEach(() => vi.clearAllMocks());

it.each([
  ["default-react", undefined],
  ["default-react", false],
  ["default-react", "true"],
  ["governed-agent", true],
  ["evidence-research", true],
])("does not enable compaction for %s / %s", async (runtimeKey, enabled) => {
  await buildAgentGraph({
    run: {
      runtimeKey,
      mode: "chat",
      configuration: { contextCompactionEnabled: enabled },
    },
    workspace: {},
    agent: {},
    disableTools: true,
  });
  expect(contextCompactionMiddleware).not.toHaveBeenCalled();
});
it("enables only opted-in ReAct and does not couple it to execution-limit overrides", async () => {
  const result = await buildAgentGraph({
    run: {
      runtimeKey: "default-react",
      mode: "chat",
      configuration: {
        contextCompactionEnabled: true,
        disableExecutionLimits: true,
        model: "GLM-5.3-CodeAgent",
      },
    },
    workspace: {},
    agent: {},
    disableTools: true,
  });
  expect(result.middleware.map((item) => item.name)).toEqual([
    "ContextCompaction",
  ]);
  const options = contextCompactionMiddleware.mock.calls[0][0];
  options.createSummaryModel();
  expect(createChatModel).toHaveBeenLastCalledWith(
    expect.objectContaining({
      model: "GLM-5.3-CodeAgent",
      maxTokens: 4000,
      maxRetries: 0,
      thinking: false,
    })
  );
});
