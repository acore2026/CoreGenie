import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../models/workspaceChats.ts", () => ({
  WorkspaceChats: {
    markHistoryInvalid: vi.fn(),
    markThreadHistoryInvalid: vi.fn(),
  },
}));

const { WorkspaceChats } = await import("../../models/workspaceChats.ts");
const { VALID_COMMANDS } = await import("../../utils/chats/index.ts");

describe("the /reset chat command", () => {
  beforeEach(() => vi.clearAllMocks());

  it("resets only the selected thread and acknowledges the command", async () => {
    const user = { id: 7 };
    const response = await VALID_COMMANDS["/reset"](
      { id: 2 },
      "/reset",
      "message-id",
      user,
      { id: 3 }
    );
    expect(WorkspaceChats.markThreadHistoryInvalid).toHaveBeenCalledWith(
      2,
      user,
      3
    );
    expect(WorkspaceChats.markHistoryInvalid).not.toHaveBeenCalled();
    expect(response).toMatchObject({
      uuid: "message-id",
      action: "reset_chat",
      error: false,
    });
  });

  it("resets the user's workspace history when no thread was supplied", async () => {
    const user = { id: 7 };
    await VALID_COMMANDS["/reset"]({ id: 2 }, "/reset", "message-id", user);
    expect(WorkspaceChats.markHistoryInvalid).toHaveBeenCalledWith(2, user);
    expect(WorkspaceChats.markThreadHistoryInvalid).not.toHaveBeenCalled();
  });
});
