import { beforeEach, describe, expect, it, vi } from "vitest";

const mockUpsert = vi.fn();
const mockUpdate = vi.fn();
const mockWithPrismaRetry = vi.fn((operation) => operation());

vi.mock("../../utils/prisma/index.ts", () => ({
  __esModule: true,
  default: {
    agent_run_commands: { upsert: mockUpsert, update: mockUpdate },
  },
}));
vi.mock("../../utils/prismaRetry.ts", () => ({
  withPrismaRetry: mockWithPrismaRetry,
}));

const { AgentRunCommand } = await import("../../models/agentRunCommand.ts");

describe("AgentRunCommand persistence", () => {
  beforeEach(() => vi.clearAllMocks());

  it("serializes command creation through the Prisma retry queue", async () => {
    mockUpsert.mockResolvedValue({
      id: "command-1",
      payload: '{"type":"cancel"}',
      result: null,
    });

    await expect(
      AgentRunCommand.create({
        id: "command-1",
        runId: "run-1",
        type: "run.cancel",
        payload: { type: "cancel" },
      })
    ).resolves.toMatchObject({ id: "command-1", payload: { type: "cancel" } });
    expect(mockWithPrismaRetry).toHaveBeenCalledTimes(1);
    expect(mockUpsert).toHaveBeenCalledTimes(1);
  });

  it("serializes command completion through the Prisma retry queue", async () => {
    mockUpdate.mockResolvedValue({
      id: "command-1",
      payload: "{}",
      result: '{"success":true}',
    });

    await expect(
      AgentRunCommand.complete("command-1", { success: true })
    ).resolves.toMatchObject({ result: { success: true } });
    expect(mockWithPrismaRetry).toHaveBeenCalledTimes(1);
    expect(mockUpdate).toHaveBeenCalledTimes(1);
  });
});
