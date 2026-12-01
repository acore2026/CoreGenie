import { beforeEach, expect, it, vi } from "vitest";

vi.mock("../../utils/middleware/validatedRequest.ts", () => ({
  validatedRequest: vi.fn(),
}));
vi.mock("../../utils/http/index.ts", () => ({
  userFromSession: vi.fn(async (_, response) => response.locals.user),
  reqBody: (request) => request.body,
}));
vi.mock("../../models/sidebarPreferences.ts", () => ({
  SidebarPreferences: {
    get: vi.fn(),
    initialize: vi.fn(),
    change: vi.fn(),
  },
}));
const { SidebarPreferences } =
  await import("../../models/sidebarPreferences.ts");
vi.mock("../../models/globalWorkspaceGroups.ts", () => ({
  GlobalWorkspaceGroups: {
    read: vi.fn(async () => ({
      groups: { groups: [], assignments: {}, collapsed: {} },
    })),
    change: vi.fn(),
  },
}));
const { GlobalWorkspaceGroups } =
  await import("../../models/globalWorkspaceGroups.ts");
const { sidebarPreferenceEndpoints } =
  await import("../../endpoints/sidebarPreferences.ts");
const { validatedRequest } =
  await import("../../utils/middleware/validatedRequest.ts");
const routes = {};
sidebarPreferenceEndpoints(
  Object.fromEntries(
    ["get", "post", "put"].map((method) => [
      method,
      (path, middleware, handler) => {
        routes[method] = { path, middleware, handler };
      },
    ])
  )
);
const response = (user) => ({
  locals: { multiUserMode: true, user },
  statusCode: 200,
  set: vi.fn(),
  status(code) {
    this.statusCode = code;
    return this;
  },
  json: vi.fn(),
  sendStatus(code) {
    this.statusCode = code;
  },
});
beforeEach(() => vi.clearAllMocks());
it("requires authentication on every method and does not accept a supplied user ID", async () => {
  const initial = {
    groups: { groups: [], assignments: {}, collapsed: {} },
    favorites: { workspaces: [], threads: [] },
  };
  const favorite = {
    type: "favorite",
    kind: "workspaces",
    id: 12,
    selected: true,
  };
  for (const method of ["get", "post", "put"]) {
    expect(routes[method].middleware).toContain(validatedRequest);
    const res = response({ id: 7 });
    await routes[method].handler(
      {
        body: { ...(method === "post" ? initial : favorite), userId: 999 },
        query: { userId: 999 },
      },
      res
    );
    expect(res.set).toHaveBeenCalledWith("Cache-Control", "no-store");
  }
  expect(SidebarPreferences.get).toHaveBeenCalledWith(7);
  expect(SidebarPreferences.initialize).toHaveBeenCalledWith(7, initial);
  expect(SidebarPreferences.change).toHaveBeenCalledWith(7, favorite);
});
it("never falls back to shared settings for missing multi-user sessions", async () => {
  const res = response(null);
  await routes.get.handler({}, res);
  expect(res.statusCode).toBe(401);
  expect(SidebarPreferences.get).not.toHaveBeenCalled();
});
it("returns a clear error without exposing database internals", async () => {
  SidebarPreferences.change.mockRejectedValueOnce(
    new Error("private database detail")
  );
  const res = response({ id: 7 });
  await routes.put.handler(
    { body: { type: "favorite", kind: "workspaces", id: 12, selected: true } },
    res
  );
  expect(res.statusCode).toBe(400);
  expect(res.json).toHaveBeenCalledWith({
    error: "分组和收藏未能同步，请稍后重试。",
  });
});
it("only lets administrators modify global groups, ignoring a role supplied in the body", async () => {
  const body = {
    type: "global-group",
    action: "create",
    name: "标准",
    scope: "public",
    role: "admin",
  };
  const regular = response({ id: 7, role: "default" });
  await routes.put.handler({ body }, regular);
  expect(regular.statusCode).toBe(403);
  expect(GlobalWorkspaceGroups.change).not.toHaveBeenCalled();
  const admin = response({ id: 1, role: "admin" });
  await routes.put.handler({ body }, admin);
  expect(GlobalWorkspaceGroups.change).toHaveBeenCalledWith(1, {
    type: "global-group",
    action: "create",
    name: "标准",
    scope: "public",
  });
});
