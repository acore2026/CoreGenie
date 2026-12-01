jest.mock("../../../models/workspace.ts", () => ({
  Workspace: {
    get: jest.fn(),
    getWithUser: jest.fn(),
    getAccessibleWithUser: jest.fn(),
  },
}));
jest.mock("../../../models/workspaceThread.ts", () => ({
  WorkspaceThread: { get: jest.fn() },
}));
jest.mock("../../../utils/http/index.ts", () => ({
  userFromSession: jest.fn(),
  multiUserMode: (response) => response.locals.multiUserMode,
}));

const { Workspace } = require("../../../models/workspace.ts");
const { WorkspaceThread } = require("../../../models/workspaceThread.ts");
const { userFromSession } = require("../../../utils/http/index.ts");
const {
  validWorkspaceSlug,
  validWorkspaceAndThreadSlug,
  manageWorkspaceThread,
} = require("../../../utils/middleware/validWorkspace.ts");

function mockResponse({ multiUserMode = true, thread = null } = {}) {
  const response = {
    locals: { multiUserMode, ...(thread ? { thread } : {}) },
    status: jest.fn(),
    send: jest.fn(),
    json: jest.fn(),
  };
  response.status.mockReturnValue(response);
  return response;
}

describe("workspace thread access", () => {
  beforeEach(() => jest.clearAllMocks());

  it.each([
    [1, "default", true],
    [2, "default", false],
    [2, "admin", false],
    [2, "manager", false],
  ])("limits drafts to their creator (%s, %s)", async (id, role, allowed) => {
    userFromSession.mockResolvedValue({ id, role });
    Workspace.getAccessibleWithUser.mockResolvedValue({ id: 10 });
    WorkspaceThread.get.mockResolvedValue({
      id: 20,
      user_id: 1,
      submittedAt: null,
    });
    const response = mockResponse();
    const next = jest.fn();
    await validWorkspaceAndThreadSlug(
      { params: { slug: "shared", threadSlug: "draft" } },
      response,
      next
    );
    expect(next.mock.calls.length).toBe(allowed ? 1 : 0);
    if (!allowed) expect(response.status).toHaveBeenCalledWith(404);
  });

  it("allows a workspace member to resolve a thread owned by another member", async () => {
    const user = { id: 2, role: "default" };
    const workspace = { id: 10, slug: "shared" };
    const thread = {
      id: 20,
      slug: "team-thread",
      user_id: 1,
      submittedAt: new Date(),
    };
    const request = {
      params: { slug: workspace.slug, threadSlug: thread.slug },
    };
    const response = mockResponse();
    const next = jest.fn();
    userFromSession.mockResolvedValue(user);
    Workspace.getAccessibleWithUser.mockResolvedValue(workspace);
    WorkspaceThread.get.mockResolvedValue(thread);

    await validWorkspaceAndThreadSlug(request, response, next);

    expect(Workspace.getAccessibleWithUser).toHaveBeenCalledWith(user, {
      slug: workspace.slug,
    });
    expect(WorkspaceThread.get).toHaveBeenCalledWith({
      slug: thread.slug,
      workspace_id: workspace.id,
    });
    expect(response.locals.thread).toBe(thread);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it.each(["chats", "agent-runs/active"])(
    "allows a public read-only visitor to read thread %s",
    async (endpoint) => {
      const user = { id: 2, role: "default" };
      const workspace = {
        id: 10,
        slug: "public-notes",
        viewerAccess: "public_readonly",
      };
      const thread = {
        id: 20,
        slug: "meeting-notes",
        user_id: 1,
        submittedAt: new Date(),
      };
      const request = {
        method: "GET",
        path: `/workspace/public-notes/thread/meeting-notes/${endpoint}`,
        params: { slug: workspace.slug, threadSlug: thread.slug },
      };
      const response = mockResponse();
      const next = jest.fn();
      userFromSession.mockResolvedValue(user);
      Workspace.getAccessibleWithUser.mockResolvedValue(workspace);
      WorkspaceThread.get.mockResolvedValue(thread);

      await validWorkspaceAndThreadSlug(request, response, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(response.locals.workspaceAccess).toBe("public_readonly");
    }
  );

  it("blocks a public read-only visitor from changing a thread", async () => {
    const workspace = {
      id: 10,
      slug: "public-notes",
      viewerAccess: "public_readonly",
    };
    const request = {
      method: "POST",
      path: "/workspace/public-notes/thread/meeting-notes/update",
      params: { slug: workspace.slug, threadSlug: "meeting-notes" },
    };
    const response = mockResponse();
    const next = jest.fn();
    userFromSession.mockResolvedValue({ id: 2, role: "default" });
    Workspace.getAccessibleWithUser.mockResolvedValue(workspace);

    await validWorkspaceAndThreadSlug(request, response, next);

    expect(response.status).toHaveBeenCalledWith(403);
    expect(WorkspaceThread.get).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("allows a public read-only visitor to load the workspace icon", async () => {
    const workspace = {
      id: 10,
      slug: "public-notes",
      viewerAccess: "public_readonly",
    };
    const request = {
      method: "GET",
      path: "/workspace/public-notes/pfp",
      params: { slug: workspace.slug },
    };
    const response = mockResponse();
    const next = jest.fn();
    userFromSession.mockResolvedValue({ id: 2, role: "default" });
    Workspace.getAccessibleWithUser.mockResolvedValue(workspace);

    await validWorkspaceSlug(request, response, next);

    expect(next).toHaveBeenCalledTimes(1);
  });

  it("prevents an ordinary member from modifying another member's thread", async () => {
    userFromSession.mockResolvedValue({ id: 2, role: "default" });
    const request = {};
    const response = mockResponse({
      thread: { id: 20, user_id: 1 },
    });
    const next = jest.fn();

    await manageWorkspaceThread(request, response, next);

    expect(next).not.toHaveBeenCalled();
    expect(response.status).toHaveBeenCalledWith(403);
    expect(response.json).toHaveBeenCalledWith({
      error: "You do not have permission to modify this workspace thread.",
    });
  });

  it.each([
    [{ id: 1, role: "default" }, "the owner"],
    [{ id: 2, role: "manager" }, "a manager"],
    [{ id: 3, role: "admin" }, "an admin"],
  ])("allows %s to modify the thread", async (user) => {
    userFromSession.mockResolvedValue(user);
    const response = mockResponse({
      thread: { id: 20, user_id: 1 },
    });
    const next = jest.fn();

    await manageWorkspaceThread({}, response, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(response.status).not.toHaveBeenCalled();
  });

  it("preserves thread modification in single-user mode", async () => {
    const response = mockResponse({
      multiUserMode: false,
      thread: { id: 20, user_id: null },
    });
    const next = jest.fn();

    await manageWorkspaceThread({}, response, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(userFromSession).not.toHaveBeenCalled();
  });
  it.each(["public_collaborative", "public_readonly", "private"])(
    "checks joint thread operations for %s",
    async (accessMode) => {
      userFromSession.mockResolvedValue({ id: 2, role: "default" });
      const response = mockResponse({
        thread: { id: 20, workspace_id: 10, user_id: 1 },
      });
      response.locals.workspace = { id: 10, accessMode };
      const next = jest.fn();
      await manageWorkspaceThread({}, response, next);
      expect(next.mock.calls.length).toBe(
        accessMode === "public_collaborative" ? 1 : 0
      );
    }
  );
});
