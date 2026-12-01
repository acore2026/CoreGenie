import { beforeEach, expect, it, vi } from "vitest";

vi.mock("../../models/agentToolExecution.ts", () => ({
  AgentToolExecution: {
    get: vi.fn().mockResolvedValue(null),
    findOperation: vi.fn().mockResolvedValue([]),
    begin: vi.fn(),
    finish: vi.fn(),
  },
}));
vi.mock("../../agent-system/artifactRegistration.ts", () => ({
  registerToolArtifacts: vi.fn(),
}));
const { z } = await import("zod");
const { defineTool, toLangChainTool } =
  await import("../../tools/descriptor.ts");
const { AgentToolContext } = await import("../../tools/context.ts");
const { registerToolArtifacts } =
  await import("../../agent-system/artifactRegistration.ts");
const { AgentToolExecution } =
  await import("../../models/agentToolExecution.ts");

beforeEach(() => vi.clearAllMocks());
function wrapped(execute) {
  return toLangChainTool(
    defineTool({
      id: "3gpp.download",
      description: "Download test",
      schema: z.object({}),
      execute,
      maxResultBytes: 100,
    }),
    new AgentToolContext({
      run: { id: "r", configuration: {} },
      workspace: { id: 1, slug: "demo" },
      emit: vi.fn(),
      signal: new AbortController().signal,
    })
  );
}
it("registers complete tool data before shortening the model result", async () => {
  let observed;
  registerToolArtifacts.mockImplementation(async ({ result }) => {
    observed = JSON.parse(JSON.stringify(result.data));
    result.artifactIds = ["artifact-1"];
  });
  const data = {
    outputs: [
      {
        directory: "/workspace/results/batch",
        files: Array(20).fill({ docx: "/workspace/results/batch/a.docx" }),
      },
    ],
  };
  const value = JSON.parse(
    await wrapped(async () => ({
      ok: true,
      code: "OK",
      summary: "Downloaded",
      data,
    })).func({}, undefined, { toolCall: { id: "one" } })
  );
  expect(observed).toEqual(data);
  expect(value.artifactIds).toEqual(["artifact-1"]);
  expect(typeof value.data).toBe("string");
  expect(AgentToolExecution.finish).toHaveBeenCalledWith(
    "r",
    "one",
    expect.objectContaining({ artifactIds: ["artifact-1"] })
  );
});
it("does not rerun or fail a successful action when attachment registration fails", async () => {
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  registerToolArtifacts.mockRejectedValue(
    new Error("temporary persistence failure")
  );
  const execute = vi.fn(async () => ({
    ok: true,
    code: "OK",
    summary: "Saved",
  }));
  try {
    expect(
      JSON.parse(
        await wrapped(execute).func({}, undefined, { toolCall: { id: "two" } })
      ).ok
    ).toBe(true);
    expect(execute).toHaveBeenCalledTimes(1);
  } finally {
    warning.mockRestore();
  }
});
