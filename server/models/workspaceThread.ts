import type { Prisma, workspace_threads, workspaces } from "@prisma/client";
import prisma from "../utils/prisma/index.ts";
import { errorMessage } from "../utils/errors/message.ts";
import { workspaceFields } from "./workspace/fields.ts";
import { randomUUID } from "node:crypto";
import truncate from "truncate";
import { stripThinkingFromText } from "../utils/helpers/index.js";
import { safeJsonParse } from "../utils/http/index.ts";

const TITLE_MAX_LENGTH = 60;
const TITLE_GENERATION_PROMPT = `Generate a concise title for this conversation.
- Use the same language as the user.
- Summarize the main intent in 3 to 8 words.
- Do not include quotes, markdown, labels, explanations, or ending punctuation.
- Do not show reasoning or thinking.
Return only the title.`;

function fallbackTitle(prompt = "") {
  const cleaned = String(prompt).replace(/\s+/g, " ").trim();
  return truncate(cleaned || WorkspaceThread.defaultName, TITLE_MAX_LENGTH);
}

function cleanGeneratedTitle(value: unknown = "") {
  const withoutThinking = stripThinkingFromText(String(value));
  const firstLine = withoutThinking
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  if (!firstLine) return null;

  const cleaned = firstLine
    .replace(/^(?:title|thread title|标题|標題)\s*[:：-]\s*/i, "")
    .replace(/^[#*_`'"“”‘’\s]+|[#*_`'"“”‘’\s.!?。！？]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  return truncate(cleaned, TITLE_MAX_LENGTH);
}

async function summarizeThreadTitle({
  workspace,
  prompt,
  response,
}: {
  workspace: workspaces;
  prompt: string;
  response?: string;
}) {
  const { createLightweightChatModel } = await import("../resources/models.js");
  const exchange = [
    `User: ${String(prompt).slice(0, 2_000)}`,
    response ? `Assistant: ${String(response).slice(0, 2_000)}` : null,
  ]
    .filter(Boolean)
    .join("\n\n");
  const model = await createLightweightChatModel({
    workspace,
    temperature: 0,
    maxTokens: 64,
    thinking: false,
  });
  const completion = await model.invoke(
    [
      { role: "system", content: TITLE_GENERATION_PROMPT },
      { role: "user", content: exchange },
    ],
    { signal: AbortSignal.timeout(8000) }
  );
  return cleanGeneratedTitle(completion?.content);
}

const WorkspaceThread = {
  defaultName: "Thread",
  writable: ["name"],

  slugify: workspaceFields.slugify,

  new: async function (
    workspace: Pick<workspaces, "id">,
    userId: number | null = null,
    data: { name?: string; slug?: string } = {}
  ) {
    try {
      const thread = await prisma.workspace_threads.create({
        data: {
          name: data.name ? String(data.name) : this.defaultName,
          slug: data.slug ? this.slugify(data.slug) : randomUUID(),
          user_id: userId ? Number(userId) : null,
          workspace_id: workspace.id,
        },
      });

      return { thread, message: null };
    } catch (error) {
      console.error(errorMessage(error));
      return { thread: null, message: errorMessage(error) };
    }
  },

  update: async function (
    prevThread: workspace_threads | null = null,
    data: Pick<Prisma.workspace_threadsUpdateInput, "name"> = {}
  ) {
    if (!prevThread) throw new Error("No thread id provided for update");

    const validData = Object.hasOwn(data, "name") ? { name: data.name } : {};

    if (Object.keys(validData).length === 0)
      return { thread: prevThread, message: "No valid fields to update!" };

    try {
      const thread = await prisma.workspace_threads.update({
        where: { id: prevThread.id },
        data: validData,
      });
      return { thread, message: null };
    } catch (error) {
      console.error(errorMessage(error));
      return { thread: null, message: errorMessage(error) };
    }
  },

  get: async function (clause: Prisma.workspace_threadsWhereInput = {}) {
    try {
      const thread = await prisma.workspace_threads.findFirst({
        where: clause,
      });

      return thread || null;
    } catch (error) {
      console.error(errorMessage(error));
      return null;
    }
  },

  delete: async function (clause: Prisma.workspace_threadsWhereInput = {}) {
    try {
      await prisma.workspace_threads.deleteMany({
        where: clause,
      });
      return true;
    } catch (error) {
      console.error(errorMessage(error));
      return false;
    }
  },

  where: async function <
    T extends Prisma.workspace_threadsInclude = Record<never, never>,
  >(
    clause: Prisma.workspace_threadsWhereInput = {},
    limit: number | null = null,
    orderBy: Prisma.workspace_threadsFindManyArgs["orderBy"] | null = null,
    include: T | null = null
  ) {
    try {
      const results = await prisma.workspace_threads.findMany({
        where: clause,
        ...(limit !== null ? { take: limit } : {}),
        ...(orderBy !== null ? { orderBy } : {}),
        include: include ?? undefined,
      });
      return results as Prisma.workspace_threadsGetPayload<{ include: T }>[];
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },

  // The first accepted prompt supplies an immediate title. Refinement runs
  // independently of the main response and never overwrites a manual rename.
  autoRenameThread: async function ({
    workspace = null,
    thread = null,
    user = null,
    onRename = null,
    prompt: initialPrompt = null,
  }: {
    workspace?: workspaces | null;
    thread?: workspace_threads | null;
    user?: { id: number } | null;
    onRename?: ((thread: workspace_threads) => unknown) | null;
    prompt?: string | null;
  }) {
    if (!workspace || !thread) return false;
    if (thread.name !== this.defaultName) return false; // don't rename if already named.

    const { WorkspaceChats } = await import("./workspaceChats.ts");
    // Existing conversations use their first saved exchange; new conversations
    // can be named before any assistant response has been persisted.
    const firstChat = await WorkspaceChats.get(
      {
        workspaceId: workspace.id,
        user_id: user?.id || null,
        thread_id: thread.id,
        include: true,
      },
      null,
      { id: "asc" }
    );
    if (!firstChat && !initialPrompt) return { renamed: false, thread };

    const answer = safeJsonParse(firstChat?.response ?? null, {});
    const response =
      answer &&
      typeof answer === "object" &&
      "text" in answer &&
      typeof answer.text === "string"
        ? answer.text
        : "";
    const prompt = firstChat?.prompt || initialPrompt;
    if (typeof prompt !== "string" || !prompt.trim())
      return { renamed: false, thread };
    let title = fallbackTitle(prompt);
    if (title === this.defaultName) title = `${title}…`;
    // Atomic claim also prevents concurrent requests from naming the same thread.
    const claimed = await prisma.workspace_threads.updateMany({
      where: { id: thread.id, name: this.defaultName },
      data: { name: title },
    });
    if (!claimed.count)
      return { renamed: false, thread: await this.get({ id: thread.id }) };
    const provisionalTitle = title;
    const notify = async (name: string) => {
      try {
        await onRename?.({ ...thread, name });
      } catch (error) {
        console.error(`Failed to notify thread rename: ${errorMessage(error)}`);
      }
    };
    await notify(provisionalTitle);
    try {
      title =
        (await summarizeThreadTitle({
          workspace,
          prompt,
          response,
        })) || title;
    } catch (error) {
      console.error(`Failed to generate thread title: ${errorMessage(error)}`);
    }

    if (title === this.defaultName) title = provisionalTitle;
    const refined =
      title !== provisionalTitle
        ? await prisma.workspace_threads.updateMany({
            where: { id: thread.id, name: provisionalTitle },
            data: { name: title },
          })
        : { count: 0 };
    if (refined.count) await notify(title);
    return { renamed: true, thread: await this.get({ id: thread.id }) };
  },
};

export {
  WorkspaceThread,
  cleanGeneratedTitle,
  fallbackTitle,
  summarizeThreadTitle,
};
