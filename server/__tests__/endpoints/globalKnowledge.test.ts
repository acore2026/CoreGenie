import { beforeEach, expect, it, vi } from "vitest";

vi.mock("../../utils/middleware/validatedRequest.ts", () => ({
  validatedRequest: vi.fn(),
}));
vi.mock("../../utils/files/multer.ts", () => ({
  handleGlobalKnowledgeUpload: vi.fn(),
}));
vi.mock("../../models/globalDocuments.ts", () => ({
  GlobalDocument: {
    all: vi.fn(),
    get: vi.fn(),
    addDocuments: vi.fn(),
    delete: vi.fn(),
  },
}));
vi.mock("../../utils/prisma/index.ts", () => ({
  __esModule: true,
  default: { users: { findMany: vi.fn() } },
}));
vi.mock("fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("fs/promises")>();
  const mocked = { unlink: vi.fn(async () => {}) };
  return { ...actual, ...mocked, default: { ...actual.default, ...mocked } };
});
const mockCollector = { online: vi.fn(), processDocument: vi.fn() };
vi.mock("../../utils/collectorApi/index.ts", () => ({
  CollectorApi: vi.fn(function () {
    return mockCollector;
  }),
}));
vi.mock("../../utils/globalKnowledge.ts", () => ({
  fallbackDownloadName: (name) => name + ".txt",
  getGlobalKnowledgeDownload: vi.fn(),
  preserveGlobalKnowledgeSource: vi.fn(async (_, name) => ({
    storageName: "unique.md",
    originalName: name,
  })),
  removeGlobalKnowledgeSource: vi.fn(async () => {}),
}));
const { GlobalDocument } = await import("../../models/globalDocuments.ts");
const prisma = (await import("../../utils/prisma/index.ts")).default;
const { validatedRequest } =
  await import("../../utils/middleware/validatedRequest.ts");
const { globalKnowledgeEndpoints } =
  await import("../../endpoints/globalKnowledge.ts");
const { getGlobalKnowledgeDownload, removeGlobalKnowledgeSource } =
  await import("../../utils/globalKnowledge.ts");
const routes = {};
globalKnowledgeEndpoints(
  Object.fromEntries(
    ["get", "post", "delete"].map((method) => [
      method,
      (path, middleware, handler) => {
        routes[method + " " + path] = { middleware, handler };
      },
    ])
  )
);
const route = (method, suffix = "") =>
  routes[method + " /system/global-knowledge" + suffix];
function response(user = { id: 7, role: "default" }) {
  return {
    locals: { user, multiUserMode: true },
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    set: vi.fn(),
    json: vi.fn(),
    attachment: vi.fn(),
    type: vi.fn(),
    send: vi.fn(),
    download: vi.fn(),
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  mockCollector.online.mockResolvedValue(true);
  prisma.users.findMany.mockResolvedValue([
    { id: 7, displayName: "张三", username: "zhang" },
  ]);
});

it("requires authentication for all routes; no administrator gate", () => {
  for (const { middleware } of Object.values(routes)) {
    expect(middleware[0]).toBe(validatedRequest);
    const next = vi.fn();
    middleware[1]({}, response(), next);
    expect(next).toHaveBeenCalled();
    const denied = response(null);
    middleware[1]({}, denied, vi.fn());
    expect(denied.statusCode).toBe(401);
  }
});

it.each(["default", "admin"])(
  "lists all files with uploader-only controls for %s",
  async (role) => {
    GlobalDocument.all.mockResolvedValue([
      {
        id: 1,
        createdBy: 7,
        metadata: JSON.stringify({ title: "资料.md", secret: "internal" }),
      },
      { id: 2, createdBy: 8, metadata: "{}", filename: "other.md" },
      { id: 3, createdBy: null, metadata: "broken", filename: "legacy.md" },
    ]);
    const res = response({ id: 7, role });
    await route("get").handler({}, res);
    const docs = res.json.mock.calls[0][0].documents;
    expect(docs.map((doc) => doc.canDelete)).toEqual([true, false, false]);
    expect(docs[0]).toMatchObject({ uploadedBy: "张三", title: "资料.md" });
    expect(JSON.stringify(docs)).not.toContain("internal");
  }
);

it("downloads another user's document for a regular member", async () => {
  GlobalDocument.get.mockResolvedValue({ id: 2, createdBy: 8 });
  getGlobalKnowledgeDownload.mockResolvedValue({
    kind: "text",
    filename: "资料.md",
    content: "shared",
  });
  const res = response();
  await route("get", "/:id/download").handler({ params: { id: "2" } }, res);
  expect(res.send).toHaveBeenCalledWith("shared");
});

it("uses the authenticated uploader and unique collector filename", async () => {
  mockCollector.processDocument.mockResolvedValue({
    success: true,
    documents: [{ location: "parsed/a.json" }],
  });
  GlobalDocument.addDocuments.mockResolvedValue({
    embedded: ["parsed/a.json"],
    failedToEmbed: [],
  });
  const res = response();
  await route("post", "/upload").handler(
    {
      body: { userId: 999 },
      file: {
        path: "/tmp/unique.md",
        filename: "unique.md",
        originalname: "资料.md",
      },
    },
    res
  );
  expect(mockCollector.processDocument).toHaveBeenCalledWith(
    "unique.md",
    expect.objectContaining({ title: "资料.md" })
  );
  expect(GlobalDocument.addDocuments).toHaveBeenCalledWith(
    ["parsed/a.json"],
    7,
    expect.objectContaining({ originalName: "资料.md" })
  );
  expect(removeGlobalKnowledgeSource).not.toHaveBeenCalled();
  expect(res.statusCode).toBe(201);
});

it("cleans failed uploads without disclosing parser diagnostics", async () => {
  mockCollector.processDocument.mockResolvedValue({
    success: false,
    reason: "/root/private stack trace",
  });
  const res = response();
  vi.spyOn(console, "error").mockImplementation(() => {});
  await route("post", "/upload").handler(
    {
      file: {
        path: "/tmp/unique.md",
        filename: "unique.md",
        originalname: "资料.md",
      },
    },
    res
  );
  expect(removeGlobalKnowledgeSource).toHaveBeenCalledWith("unique.md");
  expect(res.statusCode).toBe(422);
  expect(JSON.stringify(res.json.mock.calls)).not.toContain("/root/");
  console.error.mockRestore();
});

it("returns forbidden on ownership denial and does not trust a supplied owner", async () => {
  GlobalDocument.delete.mockRejectedValue({
    code: "GLOBAL_DOCUMENT_FORBIDDEN",
  });
  const res = response();
  await route("delete", "/:id").handler(
    { params: { id: "2" }, body: { userId: 8 } },
    res
  );
  expect(GlobalDocument.delete).toHaveBeenCalledWith(2, 7);
  expect(res.statusCode).toBe(403);
});
