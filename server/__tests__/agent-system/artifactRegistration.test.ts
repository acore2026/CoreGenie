import { beforeEach, describe, expect, it, vi } from "vitest";

const mockArtifact = {
  forRun: vi.fn(),
  outputExecutionsForRun: vi.fn(),
  registerWorkspaceOutput: vi.fn(),
};

vi.mock("fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("fs/promises")>();
  const mocked = { stat: vi.fn(), readFile: vi.fn() };
  return { ...actual, ...mocked, default: { ...actual.default, ...mocked } };
});
vi.mock("../../models/agentRunArtifact.ts", () => ({
  AgentRunArtifact: mockArtifact,
}));

import fs from "fs/promises";
const {
  completeInlineDatasetResponse,
  referencedWorkspacePaths,
  registerRunArtifacts,
  replyReferences,
  registerWorkspaceOutputs,
  toolOutputReferences,
  collectRunOutputs,
  outputRelativePath,
} = await import("../../agent-system/artifactRegistration.ts");

describe("Agent artifact registration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockArtifact.forRun.mockResolvedValue([]);
    mockArtifact.outputExecutionsForRun.mockResolvedValue([]);
    mockArtifact.registerWorkspaceOutput.mockImplementation(
      async (artifact) => ({
        ...artifact,
        id: `artifact-${artifact.storagePath}`,
        title: artifact.description,
        metadata: { ...artifact.metadata, description: artifact.description },
      })
    );
    fs.stat.mockResolvedValue({ isFile: () => true, size: 321 });
    fs.readFile.mockResolvedValue("");
  });

  it("extracts concrete workspace paths but ignores globs", () => {
    expect(
      referencedWorkspacePaths(
        "`/workspace/results/S2 001.docx` and /workspace/results/a.json， not /workspace/results/*.docx"
      )
    ).toEqual(["/workspace/results/S2 001.docx", "/workspace/results/a.json"]);
  });

  it("registers existing files explicitly reported by write tasks", async () => {
    const workspaceManager = {
      validatePath: vi.fn((relative) => `/storage/workspace-2/${relative}`),
    };
    const artifacts = await registerRunArtifacts({
      runId: "run-1",
      tasks: [
        {
          id: "download",
          writeIntent: true,
          resultSummary:
            "[会议原始提案](/workspace/docs/S2-001.docx) 和 [修订后的提案](/workspace/docs/S2-002.docx)",
        },
        {
          id: "read",
          writeIntent: false,
          resultSummary: "Read /workspace/private/input.docx",
        },
      ],
      finalResponse: "Files are in /workspace/docs/S2-001.docx",
      workspaceManager,
    });

    expect(mockArtifact.registerWorkspaceOutput).toHaveBeenCalledTimes(2);
    expect(mockArtifact.registerWorkspaceOutput).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: "run-1",
        taskId: "download",
        storagePath: "docs/S2-001.docx",
        mimeType:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        byteSize: 321,
      })
    );
    expect(artifacts).toHaveLength(2);
  });

  it("attaches a final referenced file even without write tasks in the default runtime", async () => {
    const result = await registerRunArtifacts({
      runId: "run-1",
      tasks: [{ id: "read", writeIntent: false }],
      finalResponse: "[审阅过的提案](/workspace/input.docx)",
      workspaceManager: { validatePath: async (value) => value },
    });
    expect(result).toHaveLength(1);
    expect(result[0].storagePath).toBe("input.docx");
  });

  it("preserves a producer's description when the final reply also links to the file", async () => {
    mockArtifact.outputExecutionsForRun.mockResolvedValue([
      {
        tool_id: "filesystem.write",
        task_id: "analysis",
        arguments: JSON.stringify({
          path: "analysis/table.csv",
          description: "每家公司的提案数量和支持方",
        }),
        result: JSON.stringify({ ok: true }),
      },
    ]);
    const artifacts = await registerRunArtifacts({
      runId: "r",
      finalResponse: "[查看统计表](/workspace/analysis/table.csv)",
      workspaceManager: { validatePath: async (path) => path },
    });
    expect(artifacts).toHaveLength(1);
    expect(artifacts[0]?.title).toBe("每家公司的提案数量和支持方");
  });

  it("attaches batch folders as ZIP downloads and keeps images together", async () => {
    const paths = toolOutputReferences(
      "3gpp.download",
      {},
      {
        ok: false,
        data: {
          outputs: [
            {
              directory: "/workspace/3gpp/KI21",
              files: [],
              fileCount: 120,
              filesTruncated: true,
            },
          ],
        },
      }
    );
    expect(paths).toEqual([
      {
        storagePath: "/workspace/3gpp/KI21",
        description: "提案下载目录（120 份）",
      },
    ]);
    const workspaceManager = { validatePath: async (value) => value };
    fs.stat.mockResolvedValue({ isFile: () => false, isDirectory: () => true });
    const artifacts = await registerWorkspaceOutputs({
      runId: "r",
      references: paths,
      workspaceManager,
    });
    expect(artifacts[0]).toMatchObject({
      kind: "workspaceDirectory",
      title: "提案下载目录（120 份）",
    });
    expect(
      await collectRunOutputs({
        workspace: { slug: "demo" },
        workspaceManager,
        artifacts,
      })
    ).toEqual([
      {
        type: "workspaceFile",
        payload: {
          workspaceSlug: "demo",
          path: "3gpp/KI21",
          filename: "KI21.zip",
          description: "提案下载目录（120 份）",
          archive: true,
          artifactId: artifacts[0].id,
        },
      },
    ]);
  });

  it("only attaches files with their own description, including multi-file sandbox results", () => {
    const a = { path: "reports/out.csv", description: "按公司统计提案数" };
    const b = {
      path: "reports/list.txt",
      description: "本次纳入统计的提案编号",
    };
    expect(toolOutputReferences("filesystem.write", a, { ok: true })).toEqual([
      { storagePath: a.path, description: a.description },
    ]);
    for (const description of [
      undefined,
      "  ",
      "out.csv",
      "reports/out.csv",
      "下载",
    ]) {
      expect(
        toolOutputReferences(
          "filesystem.write",
          { path: a.path, description },
          { ok: true }
        )
      ).toEqual([]);
    }
    expect(
      toolOutputReferences(
        "bash",
        { resultFiles: [a, b] },
        { ok: true, data: "Saved /workspace/intermediate.txt" }
      )
    ).toEqual(
      [a, b].map(({ path, description }) => ({
        storagePath: path,
        description,
      }))
    );
    expect(
      toolOutputReferences("python", { resultFiles: [a] }, { ok: false })
    ).toEqual([]);
    expect(toolOutputReferences("filesystem.read", a, { ok: true })).toEqual(
      []
    );
    expect(
      replyReferences(
        "[指标对比表](</workspace/reports/a b.csv>) [下载](/workspace/debug.log) `/workspace/tmp.py`"
      )
    ).toEqual([
      { storagePath: "/workspace/reports/a b.csv", description: "指标对比表" },
    ]);
  });

  it.each([
    "/workspace",
    "/workspace/",
    "../secret",
    "/workspace/../secret",
    "/workspace/_meta/tasks/a.json",
    "/workspace/.env",
    "/workspace/_tmp/a.md",
    "/workspace/tmp/script.py",
    "/workspace/proposal/S2-123.assets/embedded/ole.bin",
  ])("excludes unsafe or internal output %s", (value) => {
    expect(outputRelativePath(value)).toBeNull();
  });

  it("deduplicates repeated file appends and omits missing files", async () => {
    const existing = {
      id: "a",
      kind: "workspaceFile",
      storagePath: "result.md",
      metadata: { description: "统计结果" },
    };
    mockArtifact.forRun.mockResolvedValue([existing]);
    const result = await registerWorkspaceOutputs({
      runId: "r",
      references: [
        { storagePath: "result.md", description: "统计结果" },
        { storagePath: "/workspace/result.md", description: "统计结果" },
      ],
      workspaceManager: { validatePath: async (v) => v },
    });
    expect(result).toEqual([existing]);
    expect(mockArtifact.registerWorkspaceOutput).not.toHaveBeenCalled();
    fs.stat.mockRejectedValue({ code: "ENOENT" });
    expect(
      await collectRunOutputs({
        runId: "r",
        workspace: { slug: "demo" },
        workspaceManager: { validatePath: async (v) => v },
      })
    ).toEqual([]);
  });

  it("appends a more complete text report for an explicitly requested list", async () => {
    const report = [
      "| # | 编号 | 标题 |",
      "|---|---|---|",
      "| 1 | A | Alpha |",
      "| 2 | B | Beta |",
      "| 3 | C | Gamma |",
    ].join("\n");
    fs.stat.mockResolvedValue({ isFile: () => true, size: report.length });
    fs.readFile.mockResolvedValue(report);
    const workspaceManager = {
      validatePath: vi.fn((relative) => `/storage/workspace-2/${relative}`),
    };

    const completed = await completeInlineDatasetResponse({
      request: "列出每个文档的编号和标题",
      responseText: "已生成 3 条记录。",
      artifacts: [{ storagePath: "reports/result.md" }],
      workspaceManager,
    });

    expect(completed.addition).toContain("工作区报告中的完整清单");
    expect(completed.text).toContain("| 3 | C | Gamma |");
  });

  it("does not duplicate a report when the response already has its rows", async () => {
    const report = "| # | 编号 |\n|---|---|\n| 1 | A |";
    fs.stat.mockResolvedValue({ isFile: () => true, size: report.length });
    fs.readFile.mockResolvedValue(report);

    await expect(
      completeInlineDatasetResponse({
        request: "list each document",
        responseText: report,
        artifacts: [{ storagePath: "reports/result.md" }],
        workspaceManager: { validatePath: vi.fn((value) => value) },
      })
    ).resolves.toEqual({ text: report, addition: "" });
  });
});
