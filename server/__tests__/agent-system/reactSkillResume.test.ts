import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  MemorySaver,
  StateGraph,
  MessagesAnnotation,
  START,
  END,
  interrupt,
} from "@langchain/langgraph";
import { AIMessage } from "@langchain/core/messages";

const { graphFactory, findMany } = vi.hoisted(() => ({
  graphFactory: vi.fn(),
  findMany: vi.fn(),
}));
vi.mock("../../agent-system/graph.ts", () => ({
  buildAgentGraph: graphFactory,
}));
vi.mock("../../utils/prisma/index.ts", () => ({
  default: { agent_tool_executions: { findMany } },
}));
vi.mock("../../agent-skills/registry.ts", async (original) => ({
  ...(await original<typeof import("../../agent-skills/registry.ts")>()),
  resolveAvailableSkill: vi.fn(),
  resolveActivatedSkillSnapshot: vi.fn(),
}));
const { executeSegment } =
  await import("../../agent-system/runtimes/default.ts");
const { AgentToolContext } = await import("../../tools/context.ts");
const { activateSkill, readSkillResource } =
  await import("../../tools/skills.ts");
const registry = await import("../../agent-skills/registry.ts");

describe("ReAct Skill activation across a user input interrupt", () => {
  it("restores the activated Skill before the first resumed resource read", async () => {
    const name = "tool-app-builder";
    const file = "references/tool-app-spec-v1.md";
    const skill = {
      name,
      scope: "global",
      revision: "pinned",
      instructions: "Read the spec",
      root: path.resolve(
        import.meta.dirname,
        "../../../agent-config/skills",
        name
      ),
      files: [{ path: file, text: true }],
      allowedTools: "",
    };
    const options = {
      run: {
        id: "test-run",
        user_id: 9,
        configuration: {},
        mode: "automatic",
        prompt: "build",
        checkpointThreadId: "test-run-graph",
      },
      agent: { id: 14 },
      workspace: { id: 132 },
      history: [],
      emit: vi.fn(),
      onToken: vi.fn(),
    };
    const checkpointer = new MemorySaver();
    // Each segment compiles a graph with a fresh tool context. The checkpoint
    // persists the graph position while the run ledger persists the activation.
    const activations = [];
    findMany.mockResolvedValue(activations);
    registry.resolveAvailableSkill.mockResolvedValue(skill);
    registry.resolveActivatedSkillSnapshot.mockResolvedValue(skill);
    graphFactory.mockImplementation((args) => {
      const ctx = new AgentToolContext(args);
      return new StateGraph(MessagesAnnotation)
        .addNode("activate", async () => {
          const result = await activateSkill.execute({ name }, ctx, {});
          expect(result.code).toBe("SKILL_ACTIVATED");
          activations.push({ arguments: JSON.stringify({ name }) });
          return {};
        })
        .addNode("ask", () => {
          interrupt({ kind: "input" });
          return {};
        })
        .addNode("read", async () => {
          const result = await readSkillResource.execute(
            { name, path: file, offset: 0 },
            ctx,
            {}
          );
          expect(result.code).toBe("SKILL_RESOURCE_READ");
          return { messages: [new AIMessage("spec read")] };
        })
        .addEdge(START, "activate")
        .addEdge("activate", "ask")
        .addEdge("ask", "read")
        .addEdge("read", END)
        .compile({ checkpointer });
    });
    expect(await executeSegment(options)).toMatchObject({ kind: "interrupt" });
    expect(findMany).not.toHaveBeenCalled();
    expect(
      await executeSegment({
        ...options,
        run: { ...options.run, configuration: { resume: { answer: "yes" } } },
      })
    ).toMatchObject({ kind: "completed" });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          run_id: "test-run",
          task_id: null,
          tool_id: "skill.activate",
          status: "completed",
        },
      })
    );
    expect(
      options.emit.mock.calls.filter(([type]) => type === "skill.activated")
    ).toHaveLength(1);
    expect(options.emit).toHaveBeenCalledWith(
      "skill.resource.used",
      expect.objectContaining({ name, revision: "pinned" })
    );
  });
});
