import { describe, expect, it, vi } from "vitest";

const mockFileStats = { isFile: () => true, size: 1024 };
const mockManager = {
  ensureInitialized: vi.fn().mockResolvedValue(undefined),
  validatePath: vi
    .fn()
    .mockResolvedValue("/tmp/workspace/3gpp-markdown/inbox/123/proposal.docx"),
};

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  const mocked = { stat: vi.fn(() => mockFileStats) };
  return { ...actual, ...mocked, default: { ...actual.default, ...mocked } };
});
vi.mock("../../services/workspaceFiles/manager.ts", () => ({
  filesystem: {
    forWorkspace: vi.fn(() => mockManager),
  },
}));

const {
  WORKSPACE_FILE_MIME,
  normalizeAgentAttachments,
  workspaceFileRelativePath,
} = await import("../../agent-system/attachments.ts");

describe("Agent workspace file attachments", () => {
  const attachment = {
    name: "proposal.docx",
    mime: WORKSPACE_FILE_MIME,
    contentString: "/workspace/3gpp-markdown/inbox/123/proposal.docx",
  };

  it("normalizes a raw workspace file for any Agent", async () => {
    await expect(
      normalizeAgentAttachments({
        attachments: [attachment],
        workspace: { id: 9 },
        agent: { runtimeConfig: { attachmentMode: "parsed" } },
      })
    ).resolves.toEqual([attachment]);
    expect(mockManager.validatePath).toHaveBeenCalledWith(
      "3gpp-markdown/inbox/123/proposal.docx"
    );
  });

  it("accepts normal workspace paths and rejects traversal", () => {
    expect(workspaceFileRelativePath("/workspace/other/file.docx")).toBe(
      "other/file.docx"
    );
    expect(
      workspaceFileRelativePath(
        "/workspace/3gpp-markdown/inbox/123/../../file.docx"
      )
    ).toBeNull();
  });
});
