import type { Prisma } from "@prisma/client";
import prisma from "../utils/prisma/index.js";
import { errorMessage } from "../utils/errors/message.ts";

type Scope = "workspace" | "global";
interface ExtractedMemory {
  content: string;
  action: "create" | "update";
  scope: "WORKSPACE" | "GLOBAL";
  updateId?: number;
}

function toInt(v: unknown) {
  const n = Number(v);
  if (!Number.isInteger(n))
    throw new Error(`Expected integer, got ${JSON.stringify(v)}`);
  return n;
}

const Memory = {
  GLOBAL_LIMIT: 5,
  WORKSPACE_LIMIT: 20,
  MAX_INJECTED_WORKSPACE_LIMIT: 5,
  VALID_SCOPES: ["workspace", "global"],

  validations: {
    id: (v: unknown) => toInt(v),
    userId: (v: unknown = null) =>
      v === null || v === undefined ? null : toInt(v),
    workspaceId: (v: unknown = null) =>
      v === null || v === undefined ? null : toInt(v),
    scope: (v = "workspace") => {
      if (!Memory.VALID_SCOPES.includes(v))
        throw new Error(`Invalid scope: ${JSON.stringify(v)}`);
      return v;
    },
    content: (v: string) => {
      if (typeof v !== "string" || v.trim().length === 0)
        throw new Error("Content must be a non-empty string");
      return v;
    },
  },

  /**
   * List a user's workspace-scoped memories, newest first.
   */
  forUserWorkspace: async function (
    userId: number | null,
    workspaceId: number
  ) {
    try {
      const memories = await prisma.memories.findMany({
        where: {
          userId: this.validations.userId(userId),
          workspaceId: this.validations.id(workspaceId),
          scope: "workspace",
        },
        orderBy: { createdAt: "desc" },
      });
      return memories;
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },

  /**
   * List a user's global-scoped memories, newest first.
   */
  globalForUser: async function (userId: number | null) {
    try {
      const memories = await prisma.memories.findMany({
        where: {
          userId: this.validations.userId(userId),
          scope: "global",
        },
        orderBy: { createdAt: "desc" },
      });
      return memories;
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },

  /**
   * Create a memory, enforcing per-scope limits (global: 5, workspace: 20).
   */
  create: async function ({
    userId,
    workspaceId = null,
    scope = "workspace",
    content,
  }: {
    userId: number | null;
    workspaceId?: number | null;
    scope?: Scope;
    content: string;
  }) {
    try {
      const count = await this.countForScope(userId, workspaceId, scope);
      const limit =
        this.validations.scope(scope) === "global"
          ? this.GLOBAL_LIMIT
          : this.WORKSPACE_LIMIT;
      if (count >= limit)
        return {
          memory: null,
          message: `Maximum ${scope} memory limit (${limit}) reached.`,
        };

      const memory = await prisma.memories.create({
        data: {
          userId: this.validations.userId(userId),
          workspaceId: this.validations.workspaceId(workspaceId),
          scope: this.validations.scope(scope),
          content: this.validations.content(content),
        },
      });
      return { memory, message: null };
    } catch (error) {
      console.error(errorMessage(error));
      return { memory: null, message: errorMessage(error) };
    }
  },

  /**
   * Update an existing memory's content.
   */
  update: async function (id: number, { content }: { content: string }) {
    try {
      const memory = await prisma.memories.update({
        where: { id: this.validations.id(id) },
        data: {
          content: this.validations.content(content),
          updatedAt: new Date(),
        },
      });
      return { memory, message: null };
    } catch (error) {
      console.error(errorMessage(error));
      return { memory: null, message: errorMessage(error) };
    }
  },

  /**
   * Delete a memory by id.
   */
  delete: async function (id: number) {
    try {
      await prisma.memories.delete({
        where: { id: this.validations.id(id) },
      });
      return true;
    } catch (error) {
      console.error(errorMessage(error));
      return false;
    }
  },

  /**
   * Promote a workspace-scoped memory to global scope.
   * Enforces the global limit and clears its workspaceId.
   */
  promoteToGlobal: async function (id: number) {
    try {
      const existing = await prisma.memories.findUnique({
        where: { id: this.validations.id(id) },
      });
      if (!existing) return { memory: null, message: "Memory not found." };
      if (existing.scope === "global")
        return { memory: existing, message: "Memory is already global." };

      const globalCount = await this.countForScope(
        existing.userId,
        null,
        "global"
      );
      if (globalCount >= this.GLOBAL_LIMIT)
        return {
          memory: null,
          message: `Maximum global memory limit (${this.GLOBAL_LIMIT}) reached.`,
        };

      const memory = await prisma.memories.update({
        where: { id: this.validations.id(id) },
        data: { scope: "global", workspaceId: null, updatedAt: new Date() },
      });
      return { memory, message: null };
    } catch (error) {
      console.error(errorMessage(error));
      return { memory: null, message: errorMessage(error) };
    }
  },

  /**
   * Demote a global memory to workspace scope, assigning it to the target workspace.
   * Enforces the per-workspace limit.
   */
  demoteToWorkspace: async function (id: number, workspaceId: number) {
    try {
      const existing = await prisma.memories.findUnique({
        where: { id: this.validations.id(id) },
      });
      if (!existing) return { memory: null, message: "Memory not found." };
      if (existing.scope === "workspace")
        return {
          memory: existing,
          message: "Memory is already workspace-scoped.",
        };

      const wsCount = await this.countForScope(
        existing.userId,
        workspaceId,
        "workspace"
      );
      if (wsCount >= this.WORKSPACE_LIMIT)
        return {
          memory: null,
          message: `Maximum workspace memory limit (${this.WORKSPACE_LIMIT}) reached.`,
        };

      const memory = await prisma.memories.update({
        where: { id: this.validations.id(id) },
        data: {
          scope: "workspace",
          workspaceId: this.validations.id(workspaceId),
          updatedAt: new Date(),
        },
      });
      return { memory, message: null };
    } catch (error) {
      console.error(errorMessage(error));
      return { memory: null, message: errorMessage(error) };
    }
  },

  /**
   * Stamp a set of memories as just-used (for recency tracking / reranking).
   */
  updateLastUsed: async function (ids: number[] = []) {
    if (!Array.isArray(ids) || ids.length === 0) return;
    try {
      await prisma.memories.updateMany({
        where: { id: { in: ids.map(this.validations.id) } },
        data: { lastUsedAt: new Date() },
      });
    } catch (error) {
      console.error(errorMessage(error));
    }
  },

  /**
   * Count a user's memories in a given scope. For "workspace" scope the workspaceId is required.
   */
  countForScope: async function (
    userId: number | null,
    workspaceId: number | null,
    scope: Scope
  ) {
    try {
      const where: Prisma.memoriesWhereInput = {
        userId: this.validations.userId(userId),
        scope: this.validations.scope(scope),
      };
      if (scope === "workspace")
        where.workspaceId = this.validations.workspaceId(workspaceId);
      return await prisma.memories.count({ where });
    } catch (error) {
      console.error(errorMessage(error));
      return 0;
    }
  },

  /**
   * Replace all of a user's workspace-scoped memories for a workspace with the given set.
   * Runs in a transaction so a failure mid-write does not leave a partial state.
   * Caps the input at this.WORKSPACE_LIMIT.
   */
  replaceWorkspaceMemories: async function (
    userId: number | null,
    workspaceId: number,
    memories: string[]
  ) {
    try {
      const safeMemories = Array.isArray(memories)
        ? memories.filter((m) => typeof m === "string" && m.trim().length > 0)
        : [];

      await prisma.$transaction(async (tx) => {
        await tx.memories.deleteMany({
          where: {
            userId: this.validations.userId(userId),
            workspaceId: this.validations.id(workspaceId),
            scope: "workspace",
          },
        });

        for (const content of safeMemories.slice(0, this.WORKSPACE_LIMIT)) {
          await tx.memories.create({
            data: {
              userId: this.validations.userId(userId),
              workspaceId: this.validations.id(workspaceId),
              scope: "workspace",
              content,
            },
          });
        }
      });
      return true;
    } catch (error) {
      console.error(errorMessage(error));
      return false;
    }
  },

  /**
   * Apply extracted memories from the two-phase Observer/Reflector pipeline.
   * Each memory has an `action` field:
   *   - "create": insert a new memory (WORKSPACE or GLOBAL)
   *   - "update": revise an existing WORKSPACE memory by ID
   * Skipped items are already filtered out before this method is called.
   */
  applyExtractedMemories: async function (
    userId: number | null,
    workspaceId: number,
    newMemories: ExtractedMemory[],
    globalSlots: number
  ) {
    const result = { workspaceCount: 0, globalCount: 0, updatedCount: 0 };
    try {
      const safeMemories = Array.isArray(newMemories)
        ? newMemories.filter(
            (m) =>
              typeof m === "object" &&
              m !== null &&
              typeof m.content === "string" &&
              m.content.trim().length > 0 &&
              ["WORKSPACE", "GLOBAL"].includes(m.scope) &&
              ["create", "update"].includes(m.action)
          )
        : [];

      const creates = safeMemories.filter((m) => m.action === "create");
      const updates = safeMemories.filter(
        (m) => m.action === "update" && typeof m.updateId === "number"
      );

      const newWorkspace = creates
        .filter((m) => m.scope === "WORKSPACE")
        .slice(0, this.WORKSPACE_LIMIT);
      const newGlobal = creates
        .filter((m) => m.scope === "GLOBAL")
        .slice(0, Math.max(0, globalSlots));

      await prisma.$transaction(async (tx) => {
        for (const { content } of newWorkspace) {
          await tx.memories.create({
            data: {
              userId: this.validations.userId(userId),
              workspaceId: this.validations.id(workspaceId),
              scope: "workspace",
              content,
            },
          });
        }

        for (const { content } of newGlobal) {
          await tx.memories.create({
            data: {
              userId: this.validations.userId(userId),
              workspaceId: null,
              scope: "global",
              content,
            },
          });
        }

        for (const { updateId, content } of updates) {
          await tx.memories.update({
            where: { id: this.validations.id(updateId) },
            data: { content, updatedAt: new Date() },
          });
        }
      });

      result.workspaceCount = newWorkspace.length;
      result.globalCount = newGlobal.length;
      result.updatedCount = updates.length;
    } catch (error) {
      console.error(errorMessage(error));
    }
    return result;
  },

  /**
   * Assign all unowned memories (userId null) to the admin account when the system enters multi-user mode.
   */
  migrateToMultiUser: async function (adminUserId: number) {
    try {
      await prisma.memories.updateMany({
        where: { userId: null },
        data: { userId: this.validations.id(adminUserId) },
      });
      return true;
    } catch (error) {
      console.error(errorMessage(error));
      return false;
    }
  },

  /**
   * Fetch the first memory matching the given where clause.
   */
  get: async function (clause: Prisma.memoriesWhereInput = {}) {
    try {
      const memory = await prisma.memories.findFirst({ where: clause });
      return memory || null;
    } catch (error) {
      console.error(errorMessage(error));
      return null;
    }
  },
};

export { Memory };
