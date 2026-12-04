import { beforeEach, describe, expect, it, vi } from "vitest";
import * as cryptoModule from "crypto";
import * as registryModule from "../../agent-system/runtimes/registry.ts";
const mockManager = {
  validatePath: vi.fn(),
  getAllowedDirectories: vi.fn(() => ["/storage/workspace-2"]),
};

vi.mock("../../models/agentToolExecution.ts", () => ({
  AgentToolExecution: {},
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  const mocked = {
    stat: vi.fn(),
    lstat: vi.fn(),
    readFile: vi.fn(),
    mkdir: vi.fn(),
    writeFile: vi.fn(),
    rename: vi.fn(),
    rm: vi.fn(),
  };
  return { ...actual, ...mocked, default: { ...actual.default, ...mocked } };
});
const mockCollector = {
  online: vi.fn(),
  parseDocument: vi.fn(),
};
vi.mock("../../utils/collectorApi/index.ts", () => ({
  CollectorApi: vi.fn(function () {
    return mockCollector;
  }),
}));
vi.mock("../../services/workspaceFiles/manager.ts", () => ({
  filesystem: {
    forWorkspace: vi.fn(() => mockManager),
  },
}));
vi.mock("../../models/documents.ts", () => ({
  Document: { get: vi.fn(), addDocuments: vi.fn() },
}));
vi.mock("../../models/agentReportPublication.ts", () => ({
  AgentReportPublication: {
    get: vi.fn(),
    begin: vi.fn(),
    complete: vi.fn(),
    fail: vi.fn(),
    forRun: vi.fn(),
  },
}));
vi.mock("../../utils/files/index.ts", () => ({
  directUploadsPath: "/storage/direct-uploads",
  documentsPath: "/storage/documents",
}));
vi.mock("../../utils/helpers/chat/LLMPerformanceMonitor.ts", () => ({
  LLMPerformanceMonitor: { countTokens: vi.fn(() => 100) },
}));

import fs from "node:fs/promises";
const { Document } = await import("../../models/documents.ts");
const { AgentReportPublication } =
  await import("../../models/agentReportPublication.ts");
const { ingestDocuments, publishReport } =
  await import("../../tools/knowledge.ts");

function context() {
  return {
    workspace: { id: 2, slug: "3gpp", name: "3GPP" },
    run: { id: "run-publish" },
    agent: { id: 7, name: "3GPP 提案分析助手（Skill）" },
    user: { id: 1 },
    emit: vi.fn(),
  };
}

const args = {
  path: "3gpp-review/reports/SA2-175/KI22/report.md",
  title: "SA2#175 KI#22 提案分析",
  description: "参会公司的技术方案与分歧",
  meeting: "SA2#175",
  ki: "KI#22",
  tdocIds: ["S2-2606085"],
};

describe("knowledge.publish", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockManager.validatePath.mockResolvedValue(
      "/storage/workspace-2/3gpp-review/reports/SA2-175/KI22/report.md"
    );
    fs.stat.mockResolvedValue({ isFile: () => true, size: 2048 });
    fs.lstat.mockResolvedValue({
      isFile: () => true,
      isSymbolicLink: () => false,
      size: 2048,
    });
    fs.readFile.mockResolvedValue("# Report\n\nS2-2606085 evidence.");
    AgentReportPublication.get.mockResolvedValue(null);
    AgentReportPublication.forRun.mockResolvedValue([]);
    AgentReportPublication.begin.mockImplementation(async (value) => ({
      ...value,
      status: "publishing",
    }));
    AgentReportPublication.complete.mockImplementation(async (id, value) => ({
      id,
      run_id: "run-publish",
      sourcePath: args.path,
      title: args.title,
      metadata: { description: args.description },
      status: "published",
      ...value,
    }));
    AgentReportPublication.fail.mockResolvedValue({ status: "failed" });
    Document.get.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 42 });
    Document.addDocuments.mockResolvedValue({
      failedToEmbed: [],
      errors: [],
      embedded: ["agent-reports/3gpp/run-publish/report.json"],
    });
    mockCollector.online.mockResolvedValue(true);
    mockCollector.parseDocument.mockResolvedValue({
      success: true,
      documents: [],
    });
  });

  it("describes publication as writing to the Workspace RAG knowledge base", () => {
    expect(publishReport.description).toMatch(/Workspace RAG knowledge base/);
    expect(publishReport.description).toMatch(/knowledge\.search/);
    expect(publishReport.description).toMatch(/not personal memory/i);
  });

  it("embeds a report and returns a workspace download output", async () => {
    const ctx = context();
    const result = await publishReport.execute(args, ctx);

    expect(result).toMatchObject({
      ok: true,
      code: "REPORT_PUBLISHED",
      data: {
        output: {
          type: "workspaceFile",
          payload: { workspaceSlug: "3gpp", path: args.path, description: args.description },
        },
      },
    });
    expect(Document.addDocuments).toHaveBeenCalledWith(
      ctx.workspace,
      ["agent-reports/3gpp/run-publish/report.json"],
      1
    );
    const writtenDocument = JSON.parse(fs.writeFile.mock.calls[0][1]);
    expect(typeof writtenDocument.agentPublication).toBe("string");
    expect(JSON.parse(writtenDocument.agentPublication)).toMatchObject({
      meeting: "SA2#175",
      ki: "KI#22",
      tdocIds: ["S2-2606085"],
      runId: "run-publish",
      agentId: 7,
    });
    expect(ctx.emit).toHaveBeenCalledWith(
      "knowledge.published",
      expect.objectContaining({ documentId: 42, tdocCount: 1 })
    );
  });

  it("is idempotent for an already published identical report", async () => {
    const crypto = cryptoModule.default;
    const content = "# Report\n\nS2-2606085 evidence.";
    AgentReportPublication.get.mockResolvedValue({
      id: "publication-1",
      status: "published",
      sourcePath: args.path,
      title: args.title,
      contentHash: crypto.createHash("sha256").update(content).digest("hex"),
    });
    const result = await publishReport.execute(args, context());
    expect(result.code).toBe("ALREADY_PUBLISHED");
    expect(Document.addDocuments).not.toHaveBeenCalled();
  });

  it("rejects changed content at an immutable published path", async () => {
    AgentReportPublication.get.mockResolvedValue({
      id: "publication-1",
      status: "published",
      sourcePath: args.path,
      title: args.title,
      contentHash: "different",
    });
    const result = await publishReport.execute(args, context());
    expect(result).toMatchObject({
      ok: false,
      code: "PUBLISHED_REPORT_CHANGED",
    });
  });

  it("blocks repeated publication attempts when the embedding model is unavailable", async () => {
    Document.addDocuments.mockRejectedValue(new Error("fetch failed"));

    const result = await publishReport.execute(args, context());

    expect(result).toMatchObject({
      ok: false,
      code: "EMBEDDING_MODEL_UNAVAILABLE",
      retryable: false,
      blocksCapability: true,
      data: { cause: "fetch failed" },
    });
    expect(AgentReportPublication.fail).toHaveBeenCalledWith(
      expect.any(String),
      "fetch failed"
    );
  });

  it("prevents a second final report path in the same run", async () => {
    AgentReportPublication.forRun.mockResolvedValue([
      {
        id: "publication-canonical",
        sourcePath: "reports/canonical.md",
        status: "published",
      },
    ]);

    const result = await publishReport.execute(args, context());

    expect(result).toMatchObject({
      ok: false,
      code: "RUN_REPORT_ALREADY_PUBLISHED",
      data: {
        publication: { sourcePath: "reports/canonical.md" },
      },
    });
    expect(AgentReportPublication.begin).not.toHaveBeenCalled();
  });

  it("binds publication to an exact filter-index manifest and coverage receipt", async () => {
    const crypto = cryptoModule.default;
    const manifestPath = "work/proposals.json";
    const receiptPath = "work/coverage.json";
    const manifest = JSON.stringify({
      schema: "3gpp-review-manifest/v1",
      count: 1,
      proposals: [
        {
          document: "S2-2606085",
          agenda: "20.6.22",
          title: "Coordination",
          source: "Huawei",
          status: "available",
        },
      ],
    });
    const receipt = JSON.stringify({
      schema: "3gpp-review-coverage/v1",
      status: "passed",
      manifestSha256: crypto
        .createHash("sha256")
        .update(manifest)
        .digest("hex"),
      expectedDocuments: ["S2-2606085"],
      extractedDocuments: ["S2-2606085"],
      missing: [],
      extra: [],
      textFiles: [
        {
          document: "S2-2606085",
          path: "work/S2-2606085.txt",
          sha256: crypto
            .createHash("sha256")
            .update("proposal body")
            .digest("hex"),
        },
      ],
      validatedAt: "2026-08-28T00:00:00Z",
    });
    mockManager.validatePath.mockImplementation(
      async (requested) => `/storage/workspace-2/${requested}`
    );
    fs.readFile.mockImplementation(async (target) => {
      if (target.endsWith("proposals.json")) return manifest;
      if (target.endsWith("coverage.json")) return receipt;
      if (target.endsWith("S2-2606085.txt")) return "proposal body";
      return "# Report\n\nS2-2606085 evidence.";
    });

    const result = await publishReport.execute(
      { ...args, manifestPath, coverageReceiptPath: receiptPath },
      {
        ...context(),
        run: {
          id: "run-publish",
          runtimeSnapshot: {
            runtimeConfig: { publicationRequiresCoverage: true },
          },
        },
      }
    );

    expect(result.code).toBe("REPORT_PUBLISHED");
    expect(AgentReportPublication.begin).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          coverage: expect.objectContaining({
            manifestPath,
            coverageReceiptPath: receiptPath,
          }),
        }),
      })
    );
    AgentReportPublication.begin.mockClear();
    fs.readFile.mockImplementation(async (target) => {
      if (target.endsWith("proposals.json")) return manifest;
      if (target.endsWith("coverage.json")) return receipt;
      if (target.endsWith("S2-2606085.txt")) return "changed after validation";
      return "# Report\n\nS2-2606085 evidence.";
    });
    const stale = await publishReport.execute(
      { ...args, manifestPath, coverageReceiptPath: receiptPath },
      context()
    );
    expect(stale.code).toBe("EXTRACTED_TEXT_CHANGED");
    expect(AgentReportPublication.begin).not.toHaveBeenCalled();
  });

  it("cannot skip required coverage after runtime config normalization", async () => {
    const { normalizeRuntimeConfig } = registryModule;
    const result = await publishReport.execute(args, {
      ...context(),
      run: {
        id: "run-publish",
        runtimeSnapshot: {
          runtimeConfig: normalizeRuntimeConfig("governed-agent", {
            publicationRequiresCoverage: true,
          }),
        },
      },
    });
    expect(result.code).toBe("COVERAGE_BINDING_REQUIRED");
    expect(AgentReportPublication.begin).not.toHaveBeenCalled();
  });

  it("rejects a publication TDoc list that differs from the manifest", async () => {
    const manifest = JSON.stringify({
      schema: "3gpp-review-manifest/v1",
      count: 1,
      proposals: [
        {
          document: "S2-2606085",
          agenda: "20.6.22",
          title: "Coordination",
          source: "Huawei",
          status: "available",
        },
      ],
    });
    mockManager.validatePath.mockImplementation(
      async (requested) => `/storage/workspace-2/${requested}`
    );
    fs.readFile.mockImplementation(async (target) => {
      if (target.endsWith("proposals.json")) return manifest;
      if (target.endsWith("coverage.json")) return "{}";
      return "# Report";
    });

    const result = await publishReport.execute(
      {
        ...args,
        tdocIds: ["S2-2606481"],
        manifestPath: "work/proposals.json",
        coverageReceiptPath: "work/coverage.json",
      },
      {
        ...context(),
        run: {
          id: "run-publish",
          runtimeSnapshot: {
            runtimeConfig: { publicationRequiresCoverage: true },
          },
        },
      }
    );

    expect(result).toMatchObject({ ok: false, code: "TDOC_SET_MISMATCH" });
    expect(AgentReportPublication.begin).not.toHaveBeenCalled();
  });
});

describe("knowledge.ingest", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockManager.validatePath.mockResolvedValue(
      "/storage/workspace-2/inbox/S2-2607173.docx"
    );
    mockManager.getAllowedDirectories.mockReturnValue(["/storage/workspace-2"]);
    fs.lstat.mockResolvedValue({
      isFile: () => true,
      isSymbolicLink: () => false,
      size: 4096,
    });
    fs.readFile.mockResolvedValue(Buffer.from("docx-content"));
    fs.rm.mockResolvedValue(undefined);
    mockCollector.online.mockResolvedValue(true);
    mockCollector.parseDocument.mockResolvedValue({
      success: true,
      documents: [
        {
          id: "parsed-1",
          title: "S2-2607173.docx",
          pageContent: "Proposal content",
          location: "direct-uploads/parsed-1.json",
          isDirectUpload: true,
        },
      ],
    });
    Document.get.mockReset().mockResolvedValue(null);
    Document.addDocuments.mockImplementation(async (_workspace, additions) => ({
      failedToEmbed: [],
      errors: [],
      embedded: additions,
    }));
  });

  it("parses, embeds, and reports a regular Workspace document as RAG knowledge", async () => {
    const ctx = context();
    const result = await ingestDocuments.execute(
      { paths: ["inbox/S2-2607173.docx"] },
      ctx
    );

    expect(result).toMatchObject({
      ok: true,
      code: "RAG_DOCUMENTS_INGESTED",
      data: {
        results: [
          expect.objectContaining({
            sourcePath: "inbox/S2-2607173.docx",
            status: "ingested",
          }),
        ],
        failed: [],
      },
    });
    expect(mockCollector.parseDocument).toHaveBeenCalledWith(
      "S2-2607173.docx",
      { absolutePath: "/storage/workspace-2/inbox/S2-2607173.docx" }
    );
    expect(Document.addDocuments).toHaveBeenCalledWith(
      ctx.workspace,
      [expect.stringMatching(/^rag-ingest\/3gpp\/.*\.json$/)],
      1
    );
    expect(fs.rm).toHaveBeenCalledWith(
      "/storage/direct-uploads/parsed-1.json",
      { force: true }
    );
    expect(ctx.emit).toHaveBeenCalledWith(
      "knowledge.ingested",
      expect.objectContaining({ ingested: 1, failed: 0 })
    );
  });

  it("states that ingestion writes to RAG and is not personal memory", () => {
    expect(ingestDocuments.description).toMatch(/RAG knowledge base/);
    expect(ingestDocuments.description).toMatch(/not personal memory/i);
    expect(ingestDocuments.description).toMatch(/knowledge\.search/);
  });
});
