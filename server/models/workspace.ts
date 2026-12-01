import type { Prisma, workspaces } from "@prisma/client";
import { randomUUID as uuidv4 } from "node:crypto";
import prisma from "../utils/prisma/index.ts";
import { errorMessage } from "../utils/errors/message.ts";
import { WorkspaceUser } from "./workspaceUsers.ts";
import { PromptHistory } from "./promptHistory.ts";
import { SystemSettings } from "./systemSettings.ts";
import { workspaceFields } from "./workspace/fields.ts";
import { workspaceQueries } from "./workspace/queries.ts";

type PromptWorkspace = Pick<workspaces, "id" | "name" | "openAiPrompt">;
const Workspace = {
  ...workspaceFields,
  ...workspaceQueries,
  defaultPrompt: SystemSettings.saneDefaultSystemPrompt,
  new: async function (
    name: string | null = null,
    creatorId: number | null = null,
    additionalFields: Record<string, unknown> = {},
    creationSetup: {
      memberIds?: number[];
      groupId?: string;
      groupName?: string;
      groupGlobal?: boolean;
    } | null = null
  ) {
    if (!name) return { workspace: null, message: "name cannot be null" };
    let slug = this.slugify(name, { lower: true });
    slug = slug || uuidv4();

    const existingBySlug = await this.get({ slug });
    if (existingBySlug !== null) {
      const slugSeed = Math.floor(10000000 + Math.random() * 90000000);
      slug = this.slugify(`${name}-${slugSeed}`, { lower: true });
    }

    // System prompts are owned by predefined Agents. Never snapshot a prompt
    // onto new workspaces, even when legacy callers provide one.
    delete additionalFields.openAiPrompt;

    try {
      if (creationSetup) {
        const { createWithSetup } = await import("./workspaceCreation.ts");
        const workspace = await createWithSetup(
          {
            name: this.validations.name(name),
            chatMode: "automatic",
            ...this.validateFields(additionalFields),
            slug,
          },
          creatorId,
          creationSetup
        );
        return { workspace, message: null };
      }
      const workspace = await prisma.workspaces.create({
        data: {
          name: this.validations.name(name),
          chatMode: "automatic",
          ...this.validateFields(additionalFields),
          slug,
        },
      });

      // If created with a user then we need to create the relationship as well.
      // If creating with an admin User it wont change anything because admins can
      // view all workspaces anyway.
      if (!!creatorId) await WorkspaceUser.create(creatorId, workspace.id);
      return { workspace, message: null };
    } catch (error) {
      console.error(errorMessage(error));
      return {
        workspace: null,
        message:
          creationSetup &&
          !(
            error &&
            typeof error === "object" &&
            "isWorkspaceSetupError" in error &&
            error.isWorkspaceSetupError
          )
            ? "工作区创建失败，请稍后重试。"
            : errorMessage(error),
      };
    }
  },

  update: async function (
    id: number | null = null,
    updates: Record<string, unknown> = {}
  ) {
    if (!id) throw new Error("No workspace id provided for update");

    const validatedUpdates = this.validateFields(updates);
    if (Object.keys(validatedUpdates).length === 0)
      return { workspace: { id }, message: "No valid fields to update!" };

    // If the user unset the chatProvider we will need
    // to then clear the chatModel as well to prevent confusion during
    // LLM loading.
    if (validatedUpdates?.chatProvider === "default") {
      validatedUpdates.chatProvider = null;
      validatedUpdates.chatModel = null;
    }

    return this._update(id, validatedUpdates);
  },

  _update: async function (
    id: number | null = null,
    data: Prisma.workspacesUncheckedUpdateInput = {}
  ) {
    if (!id) throw new Error("No workspace id provided for update");

    try {
      const workspace = await prisma.workspaces.update({
        where: { id },
        data,
      });
      return { workspace, message: null };
    } catch (error) {
      console.error(errorMessage(error));
      return { workspace: null, message: errorMessage(error) };
    }
  },

  trackChange: async function (
    prevData: PromptWorkspace,
    newData: Partial<Pick<PromptWorkspace, "openAiPrompt">>,
    user: { id: number } | null
  ) {
    try {
      await this._trackWorkspacePromptChange(prevData, newData, user);
      return;
    } catch (error) {
      console.error("Error tracking workspace change:", errorMessage(error));
      return;
    }
  },

  _trackWorkspacePromptChange: async function (
    prevData: PromptWorkspace,
    newData: Partial<Pick<PromptWorkspace, "openAiPrompt">>,
    user: { id: number } | null = null
  ) {
    if (
      !!newData?.openAiPrompt && // new prompt is set
      !!prevData?.openAiPrompt && // previous prompt was not null (default)
      prevData?.openAiPrompt !== this.defaultPrompt && // previous prompt was not default
      newData?.openAiPrompt !== prevData?.openAiPrompt // previous and new prompt are not the same
    )
      await PromptHistory.handlePromptChange(prevData, user); // log the change to the prompt history

    const { EventLogs } = await import("./eventLogs.ts");
    if (
      !newData?.openAiPrompt || // no prompt change
      newData?.openAiPrompt === this.defaultPrompt || // new prompt is default prompt
      newData?.openAiPrompt === prevData?.openAiPrompt // same prompt
    )
      return;

    await EventLogs.logEvent(
      "workspace_prompt_changed",
      {
        workspaceName: prevData?.name,
        prevSystemPrompt: prevData?.openAiPrompt || this.defaultPrompt,
        newSystemPrompt: newData?.openAiPrompt,
      },
      user?.id
    );
    return;
  },

  // Direct DB queries for API use only.
  _findMany: async function <T extends Prisma.workspacesFindManyArgs>(
    prismaQuery?: Prisma.SelectSubset<T, Prisma.workspacesFindManyArgs>
  ) {
    try {
      const results = await prisma.workspaces.findMany(prismaQuery);
      return results;
    } catch (error) {
      console.error(errorMessage(error));
      return null;
    }
  },

  _findFirst: async function <T extends Prisma.workspacesFindFirstArgs>(
    prismaQuery?: Prisma.SelectSubset<T, Prisma.workspacesFindFirstArgs>
  ) {
    try {
      const results = await prisma.workspaces.findFirst(prismaQuery);
      return results;
    } catch (error) {
      console.error(errorMessage(error));
      return null;
    }
  },

  upsert: async function (
    clause: Prisma.workspacesWhereUniqueInput,
    createData: Prisma.workspacesUncheckedCreateInput,
    updateData: Prisma.workspacesUncheckedUpdateInput = {}
  ) {
    try {
      const workspace = await prisma.workspaces.upsert({
        where: clause,
        update: updateData,
        create: createData,
      });
      return { workspace, error: null };
    } catch (error) {
      console.error(errorMessage(error));
      return { workspace: null, error: errorMessage(error) };
    }
  },

  promptHistory: async function ({ workspaceId }: { workspaceId: number }) {
    try {
      const results = await PromptHistory.forWorkspace(workspaceId);
      return results;
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },

  deleteAllPromptHistory: async function ({
    workspaceId,
  }: {
    workspaceId: number;
  }) {
    try {
      return await PromptHistory.delete({ workspaceId });
    } catch (error) {
      console.error(errorMessage(error));
      return false;
    }
  },

  deletePromptHistory: async function ({
    workspaceId,
    id,
  }: {
    workspaceId: number;
    id: number;
  }) {
    try {
      return await PromptHistory.delete({ id, workspaceId });
    } catch (error) {
      console.error(errorMessage(error));
      return false;
    }
  },

  supportsNativeToolCalling: async function (
    workspace: Partial<workspaces> = {}
  ) {
    if (!workspace) return false;
    const provider =
      workspace?.agentProvider ??
      workspace?.chatProvider ??
      process.env.LLM_PROVIDER ??
      "openai";
    return ["openai", "generic-openai"].includes(provider);
  },

  isAgentCommandAvailable: async function (workspace: workspaces) {
    if (workspace.chatMode !== "automatic") return true;
    const nativeToolCalling = await this.supportsNativeToolCalling(workspace);
    return nativeToolCalling === false;
  },
};

export { Workspace };
