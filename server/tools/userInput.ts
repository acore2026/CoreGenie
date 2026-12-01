import { z } from "zod";
import { randomUUID as uuidv4 } from "node:crypto";
import { interrupt } from "@langchain/langgraph";
import { defineTool } from "./definition.ts";

function normalizeUserQuestions(
  questions: { question: string; type?: string; options?: string[] }[] = []
) {
  return questions.map(({ question, type = "text", options = [] }) => ({
    kind: type === "text" ? "input" : "choice",
    question,
    options,
    multiSelect: type === "multiple",
    allowOther: true,
  }));
}

const askUser = defineTool({
  id: "user.ask",
  name: "ask_user",
  description:
    "Pause the Agent and ask the user for information that is required to continue. Do not use this for optional clarification.",
  schema: z.object({
    questions: z
      .array(
        z.object({
          question: z.string().min(1),
          type: z.enum(["text", "single", "multiple"]).default("text"),
          options: z.array(z.string()).default([]),
        })
      )
      .min(1)
      .max(3),
  }),
  action: false,
  execute: async ({ questions }) =>
    interrupt({
      kind: "input",
      requestId: uuidv4(),
      questions: normalizeUserQuestions(questions),
    }),
});

export { askUser, normalizeUserQuestions };
