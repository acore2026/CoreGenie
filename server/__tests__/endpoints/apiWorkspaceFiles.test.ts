import { afterEach, describe, expect, it, vi } from "vitest";

import fs from "fs/promises";
import path from "path";
const filesystem = (await import("../../services/workspaceFiles/manager.ts"))
  .filesystem;
import {
  apiWorkspaceFileEndpoints,
  loadApiWorkspace,
  registerWorkspaceFileRoutes,
  safeWorkspaceEntryName,
} from "../../endpoints/workspaceFiles.ts";
import { Workspace } from "../../models/workspace.ts";

describe("developer workspace file API", () => {
  afterEach(() => vi.restoreAllMocks());

  it("stores conversation drops under upload with unique paths and original bytes", async () => {
    let upload;
    registerWorkspaceFileRoutes(
      {
        get: vi.fn(),
        patch: vi.fn(),
        delete: vi.fn(),
        post: (_path, _middleware, handler) => {
          upload = handler;
        },
      },
      { prefix: "/files", middleware: [] }
    );
    const root = "/tmp/workspace-drop-test";
    vi.spyOn(filesystem, "forWorkspace").mockReturnValue({
      ensureInitialized: vi.fn(),
      getAllowedDirectories: () => [root],
      validatePath: async (target) => path.resolve(root, target),
    });
    vi.spyOn(fs, "mkdir").mockResolvedValue();
    vi.spyOn(fs, "writeFile").mockResolvedValue();
    vi.spyOn(fs, "stat").mockResolvedValue({ size: 3 });
    const request = {
      body: { destination: "conversation", path: "../../ignored" },
      file: { originalname: "会议.pdf", buffer: Buffer.from("PDF") },
    };
    const first = mockResponse({ id: 1 });
    const second = mockResponse({ id: 1 });
    await upload(request, first);
    await upload(request, second);
    const file = first.json.mock.calls[0][0].file;
    expect(file.path).toMatch(/^upload\/[a-f0-9-]+\/会议.pdf$/);
    expect(second.json.mock.calls[0][0].file.path).not.toBe(file.path);
    expect(fs.writeFile).toHaveBeenCalledWith(
      path.join(root, file.path),
      Buffer.from("PDF"),
      { flag: "wx" }
    );
    expect(first.status).toHaveBeenCalledWith(200);
  });

  it("registers API-key upload, file-manager, preview, download, archive, and delete routes", () => {
    const routes = [];
    const app = {
      get: vi.fn((path) => routes.push(["GET", path])),
      post: vi.fn((path) => routes.push(["POST", path])),
      patch: vi.fn((path) => routes.push(["PATCH", path])),
      delete: vi.fn((path) => routes.push(["DELETE", path])),
    };
    apiWorkspaceFileEndpoints(app);
    expect(routes).toEqual(
      expect.arrayContaining([
        ["POST", "/v1/workspace/:slug/files/upload"],
        ["GET", "/v1/workspace/:slug/files"],
        ["GET", "/v1/workspace/:slug/files/preview"],
        ["GET", "/v1/workspace/:slug/files/download"],
        ["GET", "/v1/workspace/:slug/files/archive"],
        ["PATCH", "/v1/workspace/:slug/files"],
        ["DELETE", "/v1/workspace/:slug/files"],
      ])
    );
  });

  it("loads the workspace without exposing an arbitrary filesystem root", async () => {
    vi.spyOn(Workspace, "get").mockResolvedValue({ id: 7, slug: "eval-space" });
    const next = vi.fn();
    const response = { locals: {}, status: vi.fn() };
    await loadApiWorkspace({ params: { slug: "eval-space" } }, response, next);
    expect(response.locals.workspace).toEqual({ id: 7, slug: "eval-space" });
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("accepts a plain Chinese entry name and rejects paths as names", () => {
    expect(safeWorkspaceEntryName("会议结论.md")).toBe("会议结论.md");
    expect(safeWorkspaceEntryName("../会议结论.md")).toBeNull();
    expect(safeWorkspaceEntryName("资料/会议结论.md")).toBeNull();
  });

  it("renames an entry inside the authenticated workspace root", async () => {
    const routes = new Map();
    const app = {
      get: vi.fn(),
      post: vi.fn(),
      patch: vi.fn((route, _middleware, handler) =>
        routes.set(`PATCH ${route}`, handler)
      ),
      delete: vi.fn(),
    };
    registerWorkspaceFileRoutes(app, {
      prefix: "/workspace/:slug/files",
      middleware: [],
    });

    const root = path.resolve("/tmp/coregenie-workspace-files-test");
    const manager = {
      ensureInitialized: vi.fn(),
      getAllowedDirectories: vi.fn(() => [root]),
      validatePath: vi.fn(async (target) => path.resolve(target)),
    };
    vi.spyOn(filesystem, "forWorkspace").mockReturnValue(manager);
    vi.spyOn(fs, "access").mockRejectedValue(
      Object.assign(new Error("missing"), { code: "ENOENT" })
    );
    vi.spyOn(fs, "rename").mockResolvedValue();
    vi.spyOn(fs, "stat").mockResolvedValue({
      isDirectory: () => false,
      size: 12,
      mtime: new Date("2026-09-20T00:00:00.000Z"),
    });

    const response = mockResponse({ id: 7 });
    await routes.get("PATCH /workspace/:slug/files")(
      {
        body: { path: "研究资料/旧名称.md", name: "新名称.md" },
      },
      response
    );

    expect(fs.rename).toHaveBeenCalledWith(
      path.join(root, "研究资料/旧名称.md"),
      path.join(root, "研究资料/新名称.md")
    );
    expect(response.status).toHaveBeenCalledWith(200);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: true,
        entry: expect.objectContaining({
          name: "新名称.md",
          path: "研究资料/新名称.md",
        }),
      })
    );
  });

  it("recursively deletes a directory but never the workspace root", async () => {
    const routes = new Map();
    const app = {
      get: vi.fn(),
      post: vi.fn(),
      patch: vi.fn(),
      delete: vi.fn((route, _middleware, handler) =>
        routes.set(`DELETE ${route}`, handler)
      ),
    };
    registerWorkspaceFileRoutes(app, {
      prefix: "/workspace/:slug/files",
      middleware: [],
    });

    const root = path.resolve("/tmp/coregenie-workspace-files-test");
    const manager = {
      ensureInitialized: vi.fn(),
      getAllowedDirectories: vi.fn(() => [root]),
      validatePath: vi.fn(async (target) => path.resolve(target)),
    };
    vi.spyOn(filesystem, "forWorkspace").mockReturnValue(manager);
    vi.spyOn(fs, "lstat").mockResolvedValue({ isDirectory: () => true });
    vi.spyOn(fs, "rm").mockResolvedValue();

    const response = mockResponse({ id: 7 });
    await routes.get("DELETE /workspace/:slug/files")(
      { query: { path: "研究资料" } },
      response
    );

    expect(fs.rm).toHaveBeenCalledWith(path.join(root, "研究资料"), {
      recursive: true,
    });
    expect(response.status).toHaveBeenCalledWith(200);

    const rootResponse = mockResponse({ id: 7 });
    await routes.get("DELETE /workspace/:slug/files")(
      { query: { path: "." } },
      rootResponse
    );
    expect(rootResponse.status).toHaveBeenCalledWith(400);
    expect(fs.rm).toHaveBeenCalledTimes(1);
  });
});

function mockResponse(workspace) {
  const response = {
    locals: { workspace },
    status: vi.fn(),
    json: vi.fn(),
  };
  response.status.mockReturnValue(response);
  response.json.mockReturnValue(response);
  return response;
}
