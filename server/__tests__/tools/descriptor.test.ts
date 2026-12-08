import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../models/agentToolExecution.ts", () => ({
  AgentToolExecution: {
    get: vi.fn().mockResolvedValue(null),
    begin: vi.fn().mockResolvedValue({}),
    finish: vi.fn().mockResolvedValue({}),
  },
}));

const { z } = await import("zod");
const { AgentToolExecution } =
  await import("../../models/agentToolExecution.ts");
const { AgentToolContext } = await import("../../tools/context.ts");
const { defineTool, toLangChainTool } =
  await import("../../tools/descriptor.ts");

function context(emit = vi.fn().mockResolvedValue(undefined)) {
  return new AgentToolContext({
    run: { id: "run-1", configuration: {} },
    workspace: { id: 1 },
    agent: { id: 1 },
    emit,
    signal: new AbortController().signal,
  });
}

it("exposes result file instructions and required fields in model-facing tools", async () => {
  const { convertToOpenAITool } =
    await import("@langchain/core/utils/function_calling");
  const { bash, python } = await import("../../tools/sandbox.ts");
  const { writeFile } = await import("../../tools/filesystem.ts");
  const { publishReport } = await import("../../tools/knowledge.ts");
  for (const descriptor of [writeFile, bash, python, publishReport]) {
    const { description, parameters } = convertToOpenAITool(
      toLangChainTool(descriptor, context())
    ).function;
    expect(description).toContain("description");
    const label = { description: expect.stringContaining("card heading") };
    if (descriptor === bash || descriptor === python) {
      expect(description).toContain("resultFiles");
      expect(parameters).toMatchObject({
        properties: {
          resultFiles: {
            items: {
              required: expect.arrayContaining(["path", "description"]),
              properties: { description: label },
            },
          },
        },
      });
    } else {
      expect(parameters).toMatchObject({ properties: { description: label } });
      if (descriptor === publishReport)
        expect(parameters.required).toContain("description");
    }
  }
});

describe("governed tool execution policy", () => {
  beforeEach(() => vi.clearAllMocks());

  it("does not emit phantom task progress for pre-planning tools", async () => {
    const emit = vi.fn().mockResolvedValue(undefined);
    const wrapped = toLangChainTool(
      defineTool({
        id: "skill.preplan-test",
        description: "Load pre-planning context",
        schema: z.object({ name: z.string() }),
        execute: async () => "loaded",
        action: false,
      }),
      context(emit)
    );

    await wrapped.func({ name: "demo" }, undefined, {
      toolCall: { id: "preplan-call" },
    });

    expect(emit).toHaveBeenCalledWith(
      "tool.completed",
      expect.objectContaining({ taskId: null, toolId: "skill.preplan-test" })
    );
    expect(emit.mock.calls.some(([type]) => type === "task.progress")).toBe(
      false
    );
  });

  it("retries a resource read once the required Skill is activated", async () => {
    const ctx = context();
    const read = toLangChainTool(
      defineTool({
        id: "skill.read_resource",
        description: "Read an activated Skill resource",
        schema: z.object({ name: z.string() }),
        action: false,
        execute: ({ name }, ctx) => ctx.activatedSkill(name)
          ? "read spec"
          : { ok: false, code: "SKILL_NOT_ACTIVATED", summary: "activate first", retryable: false },
      }),
      ctx
    );
    const invoke = (id: string) => read.func({ name: "demo" }, undefined, { toolCall: { id } });
    expect(JSON.parse(await invoke("before")).code).toBe("SKILL_NOT_ACTIVATED");
    vi.spyOn(ctx, "activatedSkill").mockReturnValue({ name: "demo", revision: "v1" });
    expect(JSON.parse(await invoke("after")).ok).toBe(true);
  });

  it.each([true, false])(
    "returns fresh results and only advises on the tenth consecutive call (action=%s)",
    async (action) => {
      let version = 0;
      const wrapped = toLangChainTool(
        defineTool({
          id: "repeat.test",
          description: "Return the current version",
          schema: z.object({ value: z.string() }),
          execute: () => ++version,
          action,
        }),
        context()
      );

      const invoke = async (value: string) =>
        JSON.parse(await wrapped.invoke({ value }));
      for (let i = 1; i <= 9; i++) {
        expect((await invoke("same")).repeatCallNotice).toBeUndefined();
      }
      await invoke("different");
      for (let i = 1; i <= 11; i++) {
        const result = await invoke("same");
        expect(result).toMatchObject({ code: "OK", data: 10 + i });
        if (i === 10) expect(result.repeatCallNotice).toContain("无需等待");
        else expect(result.repeatCallNotice).toBeUndefined();
      }
    }
  );

  it("rebuilds a preview of the same directory after editing the package", async () => {
    const { preview } = await import("../../tools/toolApps.ts");
    const ctx = context();
    let valid = false;
    const build = vi.fn(() => {
      if (!valid) throw new Error("Invalid test assertion");
      return { ok: true, code: "PREVIEW_READY", summary: "Preview is ready" };
    });
    const previewTool = toLangChainTool({ ...preview, execute: build }, ctx);
    const editTool = toLangChainTool(
      defineTool({
        id: "edit",
        description: "Fix the workspace test assertion",
        schema: z.object({}),
        execute: () => {
          valid = true;
        },
      }),
      ctx
    );
    const args = { directory: "tool-apps/example" };
    for (let i = 1; i <= 10; i++) {
      const result = JSON.parse(await previewTool.invoke(args));
      expect(result).toMatchObject({
        code: "TOOL_ERROR",
        summary: "Invalid test assertion",
      });
      if (i === 10) expect(result.repeatCallNotice).toContain("无需等待");
    }
    await editTool.invoke({});
    const result = JSON.parse(await previewTool.invoke(args));
    expect(build).toHaveBeenCalledTimes(11);
    expect(result).toMatchObject({ code: "PREVIEW_READY" });
    expect(result.repeatCallNotice).toBeUndefined();
  });

  it("retries an identical read after a retryable failure", async () => {
    const execute = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        code: "HTTP_503",
        summary: "Temporary failure",
        retryable: true,
      })
      .mockResolvedValueOnce("usable result");
    const wrapped = toLangChainTool(
      defineTool({
        id: "read.retryable",
        description: "Read a retryable value",
        schema: z.object({ value: z.string() }),
        execute,
        action: false,
      }),
      context()
    );

    await wrapped.func({ value: "same" }, undefined, {
      toolCall: { id: "call-1" },
    });
    const second = JSON.parse(
      await wrapped.func({ value: "same" }, undefined, {
        toolCall: { id: "call-2" },
      })
    );

    expect(execute).toHaveBeenCalledTimes(2);
    expect(second).toMatchObject({ ok: true, code: "OK" });
  });

  it("executes concurrent identical reads only once", async () => {
    let finishRead;
    const execute = vi.fn(
      () =>
        new Promise((resolve) => {
          finishRead = () => resolve("usable result");
        })
    );
    const wrapped = toLangChainTool(
      defineTool({
        id: "read.concurrent",
        description: "Read a value once",
        schema: z.object({ value: z.string() }),
        execute,
        action: false,
      }),
      context()
    );

    const first = wrapped.func({ value: "same" }, undefined, {
      toolCall: { id: "call-1" },
    });
    await new Promise((resolve) => setImmediate(resolve));
    const second = wrapped.func({ value: "same" }, undefined, {
      toolCall: { id: "call-2" },
    });
    finishRead();

    const [firstResult, secondResult] = await Promise.all([first, second]);
    expect(JSON.parse(firstResult)).toMatchObject({ ok: true, code: "OK" });
    expect(JSON.parse(secondResult)).toMatchObject({
      ok: true,
      code: "RESULT_REUSED",
      reused: true,
    });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("checks again on a new read after a non-retryable result", async () => {
    const execute = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        code: "NOT_FOUND",
        summary: "Missing",
        retryable: false,
      })
      .mockResolvedValueOnce("now exists");
    const wrapped = toLangChainTool(
      defineTool({
        id: "read.missing",
        description: "Read a file",
        schema: z.object({}),
        execute,
        action: false,
      }),
      context()
    );
    expect(JSON.parse(await wrapped.invoke({})).code).toBe("NOT_FOUND");
    expect(JSON.parse(await wrapped.invoke({})).data).toBe("now exists");
  });

  it("replays a completed call ID without repeating the action", async () => {
    const execute = vi.fn();
    const result = { ok: true, code: "SAVED", summary: "Already saved" };
    AgentToolExecution.get.mockResolvedValueOnce({
      status: "completed",
      result,
    });
    const wrapped = toLangChainTool(
      defineTool({
        id: "write.replay",
        description: "Save a file",
        schema: z.object({}),
        execute,
      }),
      context()
    );
    const response = await wrapped.func({}, undefined, {
      toolCall: { id: "saved" },
    });
    expect(JSON.parse(response)).toEqual(result);
    expect(execute).not.toHaveBeenCalled();
  });

  it("blocks a failed capability without executing more variants", async () => {
    const emit = vi.fn().mockResolvedValue(undefined);
    const execute = vi.fn().mockResolvedValue({
      ok: false,
      code: "SANDBOX_UNAVAILABLE",
      summary: "Sandbox runtime is unavailable.",
      retryable: false,
      blocksCapability: true,
    });
    const wrapped = toLangChainTool(
      defineTool({
        id: "python",
        description: "Run Python",
        schema: z.object({ code: z.string() }),
        execute,
        failureScope: "Sandbox runtime",
      }),
      context(emit)
    );

    const first = JSON.parse(
      await wrapped.func({ code: "first" }, undefined, {
        toolCall: { id: "call-1" },
      })
    );
    const second = JSON.parse(
      await wrapped.func({ code: "changed" }, undefined, {
        toolCall: { id: "call-2" },
      })
    );

    expect(first.code).toBe("SANDBOX_UNAVAILABLE");
    expect(second.code).toBe("CAPABILITY_UNAVAILABLE");
    expect(execute).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith(
      "tool.failed",
      expect.objectContaining({ code: "SANDBOX_UNAVAILABLE" })
    );
    expect(emit).toHaveBeenCalledWith(
      "tool.skipped",
      expect.objectContaining({ code: "CAPABILITY_UNAVAILABLE" })
    );
  });

  it("blocks related failed operations until their recovery request succeeds", async () => {
    const emit = vi.fn().mockResolvedValue(undefined);
    const execute = vi.fn().mockImplementation(async ({ value }) =>
      value === "parent"
        ? "official directory listing"
        : {
            ok: false,
            code: "HTTP_403",
            summary: "HTTP 403 Forbidden",
            retryable: false,
            countsTowardFailureFamily: true,
          }
    );
    const wrapped = toLangChainTool(
      defineTool({
        id: "read.family",
        description: "Read related test values",
        schema: z.object({ value: z.string() }),
        execute,
        action: false,
        failureFamily: ({ value }) => ({
          key: "example-family",
          recovery: value === "parent",
          blockedSummary: "Open the parent first.",
        }),
      }),
      context(emit)
    );

    await wrapped.func({ value: "wrong-a" }, undefined, {
      toolCall: { id: "call-1" },
    });
    await wrapped.func({ value: "wrong-b" }, undefined, {
      toolCall: { id: "call-2" },
    });
    const blocked = JSON.parse(
      await wrapped.func({ value: "wrong-c" }, undefined, {
        toolCall: { id: "call-3" },
      })
    );
    await wrapped.func({ value: "parent" }, undefined, {
      toolCall: { id: "call-4" },
    });
    await wrapped.func({ value: "correct-child" }, undefined, {
      toolCall: { id: "call-5" },
    });

    expect(blocked).toMatchObject({ ok: false, code: "NO_PROGRESS" });
    expect(execute).toHaveBeenCalledTimes(4);
    expect(execute.mock.calls.at(-1)[0]).toEqual({ value: "correct-child" });
  });
});
