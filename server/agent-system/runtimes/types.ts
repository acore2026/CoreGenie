import type { BaseMessageLike } from "@langchain/core/messages";
import type { RunnableConfig } from "@langchain/core/runnables";
import type {
  SharedBudget,
  ToolRun,
  AgentToolContext,
} from "../../tools/context.ts";
import type { ActivatedSkill } from "../activatedSkills.ts";
import type { Attachment } from "../../utils/helpers/chat/responses.ts";
import type { AgentSubmission } from "../submission.ts";
export type Turn = { turnId: string };
export type RuntimeResult =
  | { kind: "completed"; text: string; sources: unknown[]; partial?: boolean }
  | {
      kind: "interrupt";
      interrupt: Record<string, unknown>;
      sources: unknown[];
    };
export interface RuntimeContext {
  run: ToolRun;
  workspace: AgentSubmission["workspace"];
  user?: AgentToolContext["user"];
  thread?: { id: number } | null;
  agent: AgentToolContext["agent"];
  history: BaseMessageLike[];
  emit: AgentToolContext["emit"];
  signal?: AbortSignal;
  runnableConfig?: RunnableConfig;
  onToken: (token: string, turn?: Turn) => void | Promise<void>;
  onAssistantTurn?: (turn: Turn) => void | Promise<void>;
  budget?: SharedBudget | null;
  activatedSkillScope?: AgentToolContext["activatedSkillScope"] | null;
  inheritedSkills?: ActivatedSkill[];
  depth?: number;
  maxLocalToolCalls?: number | null;
}
export function runAttachments(value: unknown): Attachment[] {
  return Array.isArray(value)
    ? value.filter(
        (file): file is Attachment => file !== null && typeof file === "object"
      )
    : [];
}
