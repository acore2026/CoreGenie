jest.mock("../../utils/http/index.ts", () => ({
  reqBody: (request) => request.body,
  multiUserMode: (response) => response.locals.multiUserMode,
  userFromSession: async (_request, response) => response.locals.user,
}));
jest.mock("../../models/workspaceThread.ts", () => ({
  WorkspaceThread: { get: jest.fn() },
}));
jest.mock("../../models/workspaceParsedFiles.ts", () => ({
  WorkspaceParsedFiles: {
    getContextMetadataAndLimits: jest.fn().mockResolvedValue({ files: [] }),
    create: jest.fn(),
  },
}));
jest.mock("../../models/threadLifecycle.ts", () => ({
  ...jest.requireActual("../../models/threadLifecycle.ts"),
  retainThreadDraft: jest.fn(),
}));
jest.mock("../../utils/collectorApi/index.ts", () => ({
  CollectorApi: jest.fn(),
}));
jest.mock("../../utils/files/multer.ts", () => ({
  handleFileUpload: jest.fn(),
}));
jest.mock("../../utils/middleware/validatedRequest.ts", () => ({
  validatedRequest: jest.fn(),
}));
jest.mock("../../utils/middleware/validWorkspace.ts", () => ({
  validWorkspaceSlug: jest.fn(),
}));
jest.mock("../../utils/middleware/multiUserProtected.ts", () => ({
  flexUserRoleValid: jest.fn(),
  ROLES: {},
}));
jest.mock("../../models/eventLogs.ts", () => ({
  EventLogs: { logEvent: jest.fn() },
}));

const {
  workspaceParsedFilesEndpoints,
} = require("../../endpoints/workspacesParsedFiles.ts");
const { WorkspaceThread } = require("../../models/workspaceThread.ts");
const {
  WorkspaceParsedFiles,
} = require("../../models/workspaceParsedFiles.ts");
const { retainThreadDraft } = require("../../models/threadLifecycle.ts");
const { CollectorApi } = require("../../utils/collectorApi/index.ts");

describe("thread file privacy", () => {
  let routes;
  const online = jest.fn();
  const parseDocument = jest.fn();
  const response = (userId = 2) => {
    const res = {
      locals: {
        workspace: { id: 10 },
        user: { id: userId },
        multiUserMode: true,
      },
      status: jest.fn(),
      sendStatus: jest.fn(),
      json: jest.fn(),
      end: jest.fn(),
    };
    res.status.mockReturnValue(res);
    res.sendStatus.mockReturnValue(res);
    return res;
  };
  beforeEach(() => {
    jest.clearAllMocks();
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
    CollectorApi.mockImplementation(() => ({ online, parseDocument }));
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
