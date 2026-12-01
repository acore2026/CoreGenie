import { beforeEach, describe, expect, it, vi } from "vitest";

const mockAuth = vi.fn();
const mockRole = vi.fn();
vi.mock("../../utils/middleware/validatedRequest.ts", () => ({
  validatedRequest: mockAuth,
}));
vi.mock("../../utils/middleware/multiUserProtected.ts", () => ({
  ROLES: { admin: "admin" },
  flexUserRoleValid: vi.fn(() => mockRole),
}));
vi.mock("../../config-sync/index.ts", () => ({
  enabled: () => true,
  status: vi.fn(),
  detail: vi.fn(),
  reconcile: vi.fn(),
}));
const sync = await import("../../config-sync/index.ts");
const { flexUserRoleValid } =
  await import("../../utils/middleware/multiUserProtected.ts");
const { configSyncEndpoints } = await import("../../endpoints/configSync.ts");

describe("configuration sync admin endpoints", () => {
  let routes, response;
  beforeEach(() => {
    vi.clearAllMocks();
    routes = new Map();
    const register = (path, middleware, handler) =>
      routes.set(path, { middleware, handler });
    configSyncEndpoints({ get: register, post: register });
    response = { json: vi.fn(), status: vi.fn() };
    response.status.mockReturnValue(response);
  });
  it("requires authentication and administrator role on every endpoint", () => {
    expect(flexUserRoleValid).toHaveBeenCalledWith(["admin"]);
    for (const { middleware } of routes.values())
      expect(middleware).toEqual([mockAuth, mockRole]);
  });
  it("passes both comparison hashes to resolution and reports stale content", async () => {
    sync.reconcile.mockResolvedValue({
      items: [{ key: "agents/sample", status: "error", error: "内容已变化" }],
    });
    const body = {
      key: "agents/sample",
      side: "file",
      fileHash: "old",
      databaseHash: "current",
    };
    await routes.get("/admin/config-sync/resolve").handler({ body }, response);
    expect(sync.reconcile).toHaveBeenCalledWith(body);
    expect(response.status).toHaveBeenCalledWith(409);
  });
  it("rejects invalid paths and choices without attempting a sync", async () => {
    await routes
      .get("/admin/config-sync/resolve")
      .handler({ body: { key: "../../outside", side: "file" } }, response);
    expect(response.status).toHaveBeenCalledWith(400);
    expect(sync.reconcile).not.toHaveBeenCalled();
  });
});
