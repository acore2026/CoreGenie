import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../models/agentToolExecution.ts", () => ({
  AgentToolExecution: {
    begin: vi.fn().mockResolvedValue(null),
    findOperation: vi.fn().mockResolvedValue([]),
    finish: vi.fn().mockResolvedValue(null),
    get: vi.fn().mockResolvedValue(null),
  },
}));
vi.mock("../../resources/agents.ts", () => ({
  resolveAgent: vi.fn(),
}));
vi.mock("../../agent-system/runtimes/invoke.ts", () => ({
  invokeAgentRuntime: vi.fn(),
}));
vi.mock("../../agent-system/observability.ts", () => ({
  childRunnableConfig: vi.fn((config) => config || {}),
}));

const { resolveAgent } = await import("../../resources/agents.ts");
const { invokeAgentRuntime } =
  await import("../../agent-system/runtimes/invoke.ts");
const { AgentToolContext } = await import("../../tools/context.ts");
const { createSubagentTool, inheritedSkillSnapshots } =
  await import("../../tools/subagent.ts");

describe("subagent Skill inheritance", () => {
  it("passes every activated Skill as a serializable child snapshot", () => {
    const context = {
      activatedSkills: () => [
        {
          id: 10,
          name: "3gpp-review",
          scope: "global",
          revision: "sha256:review",
          root: "/private/skill/package",
          allowedTools: "bash web.fetch",
          instructions: "Review TDocs.",
          files: [{ path: "scripts/3gpp_tdocs.py", text: true }],
        },
        {
          id: 11,
          name: "3gpp-position-evolution",
          scope: "global",
          revision: "sha256:evolution",
          allowedTools: "filesystem.read",
          instructions: "Trace positions.",
          files: [],
        },
      ],
    };

    const inherited = inheritedSkillSnapshots(context);
    expect(inherited.map((skill) => skill.name)).toEqual([
      "3gpp-review",
      "3gpp-position-evolution",
    ]);
    expect(inherited[0]).toMatchObject({
      revision: "sha256:review",
      skillRoot: "skill://3gpp-review",
      instructions: "Review TDocs.",
    });
    expect(inherited[0]).not.toHaveProperty("root");
  });
});

describe("subagent action serialization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("lets a child write acquire the shared action lock", async () => {
    const context = new AgentToolContext({
      run: { id: "run-1", configuration: {} },
      workspace: { id: 1 },
      user: { id: 1 },
      agent: { id: 1 },
      emit: vi.fn().mockResolvedValue(null),
      signal: new AbortController().signal,
    });
    const runAction = vi.spyOn(context, "runAction");
    resolveAgent.mockResolvedValue({ id: 2, name: "Writer" });
    invokeAgentRuntime.mockImplementation(async () => {
      await context.runAction(async () => "child write completed");
      return { kind: "completed", text: "child completed" };
    });

    const subagent = createSubagentTool(context, [
      { id: 2, name: "Writer", description: "Writes an artifact." },
    ]);
    const result = await Promise.race([
      subagent.invoke({ agent_id: 2, task: "Write the artifact." }),
      new Promise((_, reject) =>
        setTimeout(
          () => reject(new Error("Nested child write deadlocked.")),
          250
        )
      ),
    ]);

    expect(JSON.parse(result)).toMatchObject({
      ok: true,
      data: "child completed",
    });
    expect(runAction).toHaveBeenCalledTimes(1);
    expect(invokeAgentRuntime).toHaveBeenCalledTimes(1);
  });
});

describe("subagent run identity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("gives each delegated Agent its own durable run id", async () => {
    const context = new AgentToolContext({
      run: { id: "parent-run", configuration: {} },
      workspace: { id: 1 },
      user: { id: 1 },
      agent: { id: 1 },
      emit: vi.fn().mockResolvedValue(null),
      signal: new AbortController().signal,
    });
    resolveAgent.mockResolvedValue({ id: 2, name: "Reader" });
    invokeAgentRuntime.mockResolvedValue({ kind: "completed", text: "done" });
    const subagent = createSubagentTool(context, [
      { id: 2, name: "Reader", description: "Reads files." },
    ]);
    await subagent.invoke({ agent_id: 2, task: "Read file A." });
    const invocation = invokeAgentRuntime.mock.calls[0][0];
    expect(invocation.runId).toEqual(expect.any(String));
    expect(invocation.runId).not.toBe("parent-run");
    expect(invocation.runtimeKey).toBe("default-react");
    expect(invocation.parentRun.id).toBe("parent-run");
  });
});
