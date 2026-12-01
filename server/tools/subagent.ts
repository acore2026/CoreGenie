import type { AgentToolContext } from "./context.ts";
import { errorMessage } from "../utils/errors/message.ts";
export type RosterEntry = {
  id: number;
  name: string;
  description?: string | null;
};
import { z } from "zod";
import { randomUUID as uuidv4 } from "node:crypto";
import { interrupt } from "@langchain/langgraph";
import { defineTool, toLangChainTool } from "./descriptor.ts";
import { resolveAgent } from "../resources/agents.ts";
import { childRunnableConfig } from "../agent-system/observability.js";
import { invokeAgentRuntime } from "../agent-system/runtimes/invoke.ts";
import { activatedSkillSnapshot } from "../agent-system/activatedSkills.ts";

function inheritedSkillSnapshots(context: AgentToolContext) {
  return context.activatedSkills().map(activatedSkillSnapshot);
}

function createSubagentTool(
  context: AgentToolContext,
  availableAgents: RosterEntry[] = []
) {
  const roster = availableAgents
    .map(
      (agent) =>
        `${agent.id}: ${agent.name} — ${agent.description || "No description"}`
    )
    .join("\n");
  const descriptor = defineTool({
    id: "agent.call",
    name: "call_agent",
    description: `Delegate a bounded task to a specialized Agent. Available Agents:\n${roster || "No other Agents are available."}`,
    // Delegation can cause writes, but it must not hold the shared action lock
    // while awaiting the child Agent. Child write tools acquire that same lock
    // individually; locking the outer call would deadlock the first child write.
    action: false,
    effect: "write",
    idempotency: "none",
    schema: z.object({
      agent_id: z.number().int().positive(),
      task: z.string().min(1),
    }),
    execute: async ({ agent_id, task }, _toolContext, runnableConfig) => {
      if (context.depth >= 6)
        throw new Error("Maximum subagent depth (6) reached.");
      context.budget.subagentCalls += 1;
      if (context.budget.subagentCalls > 100)
        throw new Error("Maximum subagent calls (100) reached.");
      if (!availableAgents.some((agent) => agent.id === agent_id))
        throw new Error("Requested Agent is not available to this Agent.");
      const child = await resolveAgent(agent_id);
      if (!child) throw new Error("Requested Agent is disabled or missing.");
      const inheritedSkills = inheritedSkillSnapshots(context);

      const childRunId = runnableConfig?.toolCall?.id || uuidv4();
      await context.emit("subagent.started", {
        childRunId,
        parentRunId: context.run.id,
        depth: context.depth + 1,
        task,
        agent: { id: child.id, name: child.name },
        activatedSkills: inheritedSkills.map(({ name, revision }) => ({
          name,
          revision,
        })),
      });
      try {
        const invocation = {
          parentRun: context.run,
          runId: childRunId,
          runtimeKey: "default-react",
          workspace: context.workspace,
          user: context.user,
          agent: child,
          prompt: task,
          checkpointThreadId: `${context.run.checkpointThreadId}:subagent:${childRunId}`,
          emit: context.emit,
          signal: context.signal,
          budget: context.budget,
          inheritedSkills,
          depth: context.depth + 1,
          maxLocalToolCalls: 1000,
          runnableConfig: childRunnableConfig(runnableConfig, {
            tags: ["subagent"],
            metadata: {
              childAgentId: String(child.id),
              subagentDepth: String(context.depth + 1),
              activatedSkills: inheritedSkills
                .map((skill) => skill.name)
                .join(","),
            },
          }),
        };
        let result = await invokeAgentRuntime(invocation);
        if (result.kind === "interrupt") {
          const response = interrupt({
            ...result.interrupt,
            parentTaskId: context.taskId,
            childRunId,
            agent: { id: child.id, name: child.name },
          });
          result = await invokeAgentRuntime({
            ...invocation,
            resume: response,
          });
        }
        if (result.kind === "interrupt")
          throw new Error(
            "The delegated Agent requested input more than once."
          );
        const response = result.text;
        await context.emit("subagent.completed", {
          childRunId,
          parentRunId: context.run.id,
          depth: context.depth + 1,
          task,
          agent: { id: child.id, name: child.name },
          response,
        });
        return response;
      } catch (error) {
        await context.emit("subagent.failed", {
          childRunId,
          parentRunId: context.run.id,
          task,
          agent: { id: child.id, name: child.name },
          error: errorMessage(error),
        });
        throw error;
      }
    },
  });
  return toLangChainTool(descriptor, context);
}

export { createSubagentTool, inheritedSkillSnapshots };
