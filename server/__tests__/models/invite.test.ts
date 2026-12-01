import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../utils/prisma/index.ts", () => ({
  __esModule: true,
  default: {
    invites: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
  },
}));

vi.mock("../../models/workspace.ts", () => ({
  Workspace: {
    where: vi.fn(),
  },
}));

vi.mock("../../models/workspaceUsers.ts", () => ({
  WorkspaceUser: {
    where: vi.fn(),
    createMany: vi.fn(),
  },
}));

vi.mock("../../models/user.ts", () => ({
  User: {
    get: vi.fn(),
  },
}));

const prisma = (await import("../../utils/prisma/index.ts")).default;
const { Invite } = await import("../../models/invite.ts");
const { Workspace } = await import("../../models/workspace.ts");
const { WorkspaceUser } = await import("../../models/workspaceUsers.ts");

describe("reusable invitations", () => {
  beforeEach(() => vi.clearAllMocks());

  it("treats pending and legacy claimed invitations as active", () => {
    expect(Invite.isActive({ status: "pending" })).toBe(true);
    expect(Invite.isActive({ status: "claimed" })).toBe(true);
    expect(Invite.isActive({ status: "disabled" })).toBe(false);
    expect(Invite.isActive(null)).toBe(false);
  });

  it("applies workspace access without consuming the invitation", async () => {
    prisma.invites.findUnique.mockResolvedValue({
      id: 12,
      status: "pending",
      workspaceIds: JSON.stringify([1, 2, 999]),
    });
    Workspace.where.mockResolvedValue([{ id: 1 }, { id: 2 }]);
    WorkspaceUser.where.mockResolvedValue([]);
    const user = { id: 44 };

    const result = await Invite.applyToUser(12, user);

    expect(result).toEqual({ success: true, error: null });
    expect(WorkspaceUser.createMany).toHaveBeenCalledWith(44, [1, 2]);
    expect(prisma.invites.update).toBeUndefined();
  });

  it("normalizes legacy claimed links to active in admin results", async () => {
    prisma.invites.findMany.mockResolvedValue([
      {
        id: 9,
        code: "reusable-code",
        status: "claimed",
        claimedBy: null,
        createdBy: null,
      },
    ]);

    const invites = await Invite.whereWithUsers();

    expect(invites).toHaveLength(1);
    expect(invites[0].status).toBe("pending");
  });
});
