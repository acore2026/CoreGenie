import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../services/sandbox/index.ts", () => ({
  sandbox: {
    run: vi.fn(),
  },
}));

const sandboxClient = (await import("../../services/sandbox/index.ts")).sandbox;
const { bash } = await import("../../tools/sandbox.ts");

describe("sandbox descriptor broker failures", () => {
  beforeEach(() => vi.clearAllMocks());

  it("requires a meaningful description for every declared result", () => {
    const parse = (item: unknown) =>
      bash.schema.safeParse({ code: "echo ready", resultFiles: [item] })
        .success;
    for (const description of [undefined, "  ", "totals.csv", "下载"])
      expect(parse({ path: "out/totals.csv", description })).toBe(false);
    expect(
      parse({ path: "out/totals.csv", description: "每家公司提交的提案数量" })
    ).toBe(true);
  });

  it("allows long conversions and retains an explicit execution deadline", () => {
    expect(bash.schema.parse({ code: "echo ready" }).timeout_seconds).toBe(900);
    expect(
      bash.schema.safeParse({ code: "echo ready", timeout_seconds: 7200 })
        .success
    ).toBe(true);
    expect(
      bash.schema.safeParse({ code: "echo ready", timeout_seconds: 7201 })
        .success
    ).toBe(false);
  });

  it("returns a retryable result when broker capacity is busy", async () => {
    sandboxClient.run.mockRejectedValue(
      Object.assign(new Error("sandbox capacity is busy; retry shortly"), {
        code: "SANDBOX_BUSY",
        retryable: true,
      })
    );

    const result = await bash.execute(
      {
        code: "echo ready",
        timeout_seconds: 30,
        cwd: "/workspace",
      },
      {
        workspace: { id: 2 },
        run: { id: "03b7e8e4-8566-472a-b11a-4c8e1673a68c" },
        activatedSkill: vi.fn(),
        emit: vi.fn(),
      }
    );

    expect(result).toMatchObject({
      ok: false,
      code: "SANDBOX_BUSY",
      retryable: true,
    });
  });
});
