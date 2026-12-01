import { beforeEach, describe, expect, it, vi } from "vitest";

const mockManager = {
  validatePath: vi.fn(),
  writeFileContent: vi.fn(),
  readFileContent: vi.fn(),
  getAllowedDirectories: vi.fn(() => ["/storage/workspace-2"]),
  searchFilesWithGlob: vi.fn(),
};

vi.mock("../../utils/prisma/index.ts", () => ({
  __esModule: true,
  default: {},
}));
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  const mocked = {
    appendFile: vi.fn(),
    readdir: vi.fn(),
  };
  return { ...actual, ...mocked, default: { ...actual.default, ...mocked } };
});
vi.mock("../../services/workspaceFiles/manager.ts", () => ({
  filesystem: {
    forWorkspace: vi.fn(() => mockManager),
  },
}));

import fs from "node:fs/promises";
const { readFile, searchFiles, writeFile, listDirectory } =
  await import("../../tools/filesystem.ts");

describe("filesystem.read", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockManager.validatePath.mockResolvedValue(
      "/storage/workspace-2/sources/SA2176_KI18_tdocs.txt"
    );
  });

  it("returns resolved same-name paths when an exact read path is missing", async () => {
    const error = new Error("ENOENT: no such file or directory");
    error.code = "ENOENT";
    mockManager.readFileContent.mockRejectedValue(error);
    mockManager.searchFilesWithGlob.mockResolvedValue([
      "/storage/workspace-2/work/SA2176_KI18_tdocs.txt",
    ]);

    const result = await readFile.execute(
      { path: "sources/SA2176_KI18_tdocs.txt" },
      { workspace: { id: 2 } }
    );

    expect(result).toMatchObject({
      ok: false,
      code: "WORKSPACE_FILE_NOT_FOUND",
      data: {
        suggestions: ["work/SA2176_KI18_tdocs.txt"],
      },
    });
  });

  it("routes Skill resource URIs away from the workspace filesystem", async () => {
    const result = await readFile.execute(
      { path: "skill://3gpp-review/SKILL.md" },
      { workspace: { id: 2 } }
    );

    expect(result).toMatchObject({
      ok: false,
      code: "SKILL_URI_NOT_WORKSPACE_PATH",
      data: {
        skillName: "3gpp-review",
        resourcePath: "SKILL.md",
      },
    });
    expect(result.summary).toContain(
      'read_skill_resource with name="3gpp-review" and path="SKILL.md"'
    );
    expect(mockManager.validatePath).not.toHaveBeenCalled();
  });

  it("does not turn a Skill root into a workspace directory", async () => {
    const result = await listDirectory.execute(
      { path: "skill://3gpp-review" },
      { workspace: { id: 2 } }
    );

    expect(result).toMatchObject({
      ok: false,
      code: "SKILL_URI_NOT_WORKSPACE_PATH",
      data: {
        skillName: "3gpp-review",
        resourcePath: null,
      },
    });
    expect(fs.readdir).not.toHaveBeenCalled();
    expect(mockManager.validatePath).not.toHaveBeenCalled();
  });
});

describe("filesystem.write", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockManager.validatePath.mockResolvedValue(
      "/storage/workspace-2/report.md"
    );
  });

  it("replaces a workspace file by default", async () => {
    const result = await writeFile.execute(
      { path: "/workspace/report.md", content: "header", append: false },
      { workspace: { id: 2 } }
    );

    expect(mockManager.writeFileContent).toHaveBeenCalledWith(
      "/storage/workspace-2/report.md",
      "header"
    );
    expect(fs.appendFile).not.toHaveBeenCalled();
    expect(result).toMatch(/^Wrote /);
  });

  it("appends bounded report sections", async () => {
    const result = await writeFile.execute(
      { path: "/workspace/report.md", content: "\nsection", append: true },
      { workspace: { id: 2 } }
    );

    expect(fs.appendFile).toHaveBeenCalledWith(
      "/storage/workspace-2/report.md",
      "\nsection",
      "utf8"
    );
    expect(mockManager.writeFileContent).not.toHaveBeenCalled();
    expect(result).toMatch(/^Appended /);
  });
});

describe("filesystem.search", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockManager.validatePath.mockResolvedValue("/storage/workspace-2");
  });

  it("returns portable sandbox paths instead of server-internal paths", async () => {
    mockManager.searchFilesWithGlob.mockResolvedValue([
      "/storage/workspace-2/uploads/id/document.docx",
    ]);

    const result = await searchFiles.execute(
      { root: "/workspace", pattern: "**/*.docx", max_results: 10 },
      { workspace: { id: 2 } }
    );

    expect(result).toEqual(["/workspace/uploads/id/document.docx"]);
  });
});
