import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../utils/http/index.ts", () => ({
  reqBody: (request) => request.body,
  multiUserMode: (response) => response.locals.multiUserMode,
  userFromSession: async (_request, response) => response.locals.user,
}));
vi.mock("../../models/workspaceThread.ts", () => ({
  WorkspaceThread: { get: vi.fn() },
}));
vi.mock("../../models/workspaceParsedFiles.ts", () => ({
  WorkspaceParsedFiles: {
    getContextMetadataAndLimits: vi.fn().mockResolvedValue({ files: [] }),
    create: vi.fn(),
  },
}));
vi.mock("../../models/threadLifecycle.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../models/threadLifecycle.ts")>()),
  retainThreadDraft: vi.fn(),
}));
vi.mock("../../utils/collectorApi/index.ts", () => ({
  CollectorApi: vi.fn(),
}));
vi.mock("../../utils/files/multer.ts", () => ({
  handleFileUpload: vi.fn(),
}));
vi.mock("../../utils/middleware/validatedRequest.ts", () => ({
  validatedRequest: vi.fn(),
}));
vi.mock("../../utils/middleware/validWorkspace.ts", () => ({
  validWorkspaceSlug: vi.fn(),
}));
vi.mock("../../utils/middleware/multiUserProtected.ts", () => ({
  flexUserRoleValid: vi.fn(),
  ROLES: {},
}));
vi.mock("../../models/eventLogs.ts", () => ({
  EventLogs: { logEvent: vi.fn() },
}));

const { workspaceParsedFilesEndpoints } =
  await import("../../endpoints/workspacesParsedFiles.ts");
const { WorkspaceThread } = await import("../../models/workspaceThread.ts");
const { WorkspaceParsedFiles } =
  await import("../../models/workspaceParsedFiles.ts");
const { retainThreadDraft } = await import("../../models/threadLifecycle.ts");
const { CollectorApi } = await import("../../utils/collectorApi/index.ts");

describe("thread file privacy", () => {
  let routes;
  const online = vi.fn();
  const parseDocument = vi.fn();
  const response = (userId = 2) => {
    const res = {
      locals: {
        workspace: { id: 10 },
        user: { id: userId },
        multiUserMode: true,
      },
      status: vi.fn(),
      sendStatus: vi.fn(),
      json: vi.fn(),
      end: vi.fn(),
    };
    res.status.mockReturnValue(res);
    res.sendStatus.mockReturnValue(res);
    return res;
  };
  beforeEach(() => {
    vi.clearAllMocks();
    routes = {};
    const register = (path, _middleware, handler) => {
      routes[path] = handler;
    };
    workspaceParsedFilesEndpoints({
      get: register,
      post: register,
      delete: register,
    });
    WorkspaceThread.get.mockResolvedValue({
      id: 20,
      user_id: 1,
      submittedAt: null,
    });
    CollectorApi.mockImplementation(function () {
      return { online, parseDocument };
    });
    online.mockResolvedValue(false);
  });
  it("rejects another user's draft file listing and scopes lookup to the workspace", async () => {
    const res = response();
    await routes["/workspace/:slug/parsed-files"](
      { query: { threadSlug: "draft" } },
      res
    );
    expect(WorkspaceThread.get).toHaveBeenCalledWith({
      slug: "draft",
      workspace_id: 10,
    });
    expect(res.sendStatus).toHaveBeenCalledWith(404);
    expect(
      WorkspaceParsedFiles.getContextMetadataAndLimits
    ).not.toHaveBeenCalled();
  });
  it("rejects parsing into someone else's draft before contacting the collector", async () => {
    const res = response();
    await routes["/workspace/:slug/parse"](
      {
        params: { slug: "workspace" },
        body: { threadSlug: "draft" },
        file: { originalname: "test.pdf" },
      },
      res
    );
    expect(res.sendStatus).toHaveBeenCalledWith(404);
    expect(retainThreadDraft).not.toHaveBeenCalled();
    expect(online).not.toHaveBeenCalled();
  });
  it("protects the creator's upload before parsing, including failed uploads", async () => {
    online.mockImplementation(async () => {
      expect(retainThreadDraft).toHaveBeenCalledWith(20);
      return false;
    });
    const res = response(1);
    await routes["/workspace/:slug/parse"](
      {
        params: { slug: "workspace" },
        body: { threadSlug: "draft" },
        file: { originalname: "test.pdf" },
      },
      res
    );
    expect(res.status).toHaveBeenCalledWith(500);
  });
  it("allows the creator and preserves default conversation listings", async () => {
    await routes["/workspace/:slug/parsed-files"](
      { query: { threadSlug: "draft" } },
      response(1)
    );
    expect(
      WorkspaceParsedFiles.getContextMetadataAndLimits
    ).toHaveBeenCalledTimes(1);
    await routes["/workspace/:slug/parsed-files"]({ query: {} }, response());
    expect(
      WorkspaceParsedFiles.getContextMetadataAndLimits
    ).toHaveBeenCalledTimes(2);
  });
});
