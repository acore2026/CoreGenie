import { beforeEach, describe, expect, it, vi } from "vitest";

const mockMemory = {
  globalForUser: vi.fn(),
  forUserWorkspace: vi.fn(),
  updateLastUsed: vi.fn(),
  create: vi.fn(),
  get: vi.fn(),
  delete: vi.fn(),
};

vi.mock("../../models/memory.ts", () => ({ Memory: mockMemory }));

const { recallMemory, storeMemory, deleteMemory } =
  await import("../../tools/memory.ts");

function context() {
  return {
    user: { id: 7 },
    workspace: { id: 11 },
    emit: vi.fn().mockResolvedValue(undefined),
  };
}

describe("memory tool context events", () => {
  beforeEach(() => vi.clearAllMocks());

  it("emits the scopes and count when memory is recalled", async () => {
    mockMemory.globalForUser.mockResolvedValue([{ id: 1, scope: "global" }]);
    mockMemory.forUserWorkspace.mockResolvedValue([
      { id: 2, scope: "workspace" },
    ]);
    const ctx = context();

    await recallMemory.execute({}, ctx);

    expect(ctx.emit).toHaveBeenCalledWith("context.memory.recalled", {
      memories: [
        { id: 1, scope: "global" },
        { id: 2, scope: "workspace" },
      ],
      count: 2,
    });
  });

  it("emits a durable update after storing memory", async () => {
    mockMemory.create.mockResolvedValue({
      memory: { id: 3, scope: "workspace", content: "Remember this" },
      message: null,
    });
    const ctx = context();

    await storeMemory.execute(
      { content: "Remember this", scope: "workspace" },
      ctx
    );

    expect(ctx.emit).toHaveBeenCalledWith("context.memory.updated", {
      action: "stored",
      count: 1,
      memoryId: 3,
      scope: "workspace",
    });
  });

  it("emits a durable update after deleting memory", async () => {
    mockMemory.get.mockResolvedValue({ id: 4, scope: "global" });
    mockMemory.delete.mockResolvedValue(true);
    const ctx = context();

    await deleteMemory.execute({ id: 4 }, ctx);

    expect(ctx.emit).toHaveBeenCalledWith("context.memory.updated", {
      action: "deleted",
      count: 1,
      memoryId: 4,
      scope: "global",
    });
  });
});
