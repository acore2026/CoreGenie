import { describe, expect, it, vi } from "vitest";

vi.mock("../../agent-skills/seed.ts", () => ({
  seedBuiltinSkills: vi.fn(),
}));
vi.mock("../../models/predefinedAgent.ts", () => ({
  PredefinedAgent: {
    all: vi.fn(),
    defaultId: vi.fn(),
  },
}));
vi.mock("../../models/predefinedAgentSkill.ts", () => ({
  PredefinedAgentSkill: { whereIds: vi.fn() },
}));

const { PredefinedAgent } = await import("../../models/predefinedAgent.ts");
const { PredefinedAgentSkill } =
  await import("../../models/predefinedAgentSkill.ts");
const { listAgents } = await import("../../endpoints/api/agents/index.ts");

describe("developer Agent catalog", () => {
  it("returns only safe Agent metadata and Skill names", async () => {
    PredefinedAgent.all.mockResolvedValue([
      {
        id: 2,
        name: "3GPP 提案分析助手",
        description: "description",
        systemPrompt: "secret prompt",
        tools: ["bash"],
        skillIds: [5],
        runtimeKey: "governed-agent",
        runtimeConfig: { attachmentMode: "workspace_file", secret: true },
      },
    ]);
    PredefinedAgent.defaultId.mockResolvedValue(2);
    PredefinedAgentSkill.whereIds.mockResolvedValue([
      { id: 5, name: "3gpp-review", instructions: "private" },
    ]);
    const json = vi.fn();
    const response = { status: vi.fn(() => ({ json })) };

    await listAgents({}, response);

    expect(PredefinedAgent.all).toHaveBeenCalledWith({
      enabledOnly: true,
      rosterOnly: true,
    });

    expect(json).toHaveBeenCalledWith({
      agents: [
        {
          id: 2,
          name: "3GPP 提案分析助手",
          description: "description",
          default: true,
          runtime: "governed-agent",
          skillNames: ["3gpp-review"],
          attachmentMode: "workspace_file",
        },
      ],
      defaultAgentId: 2,
    });
    const payload = json.mock.calls[0][0];
    expect(payload.agents[0]).not.toHaveProperty("systemPrompt");
    expect(payload.agents[0]).not.toHaveProperty("tools");
    expect(payload.agents[0]).not.toHaveProperty("runtimeConfig");
  });
});
