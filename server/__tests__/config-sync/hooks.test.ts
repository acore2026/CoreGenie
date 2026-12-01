import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockScan = vi.fn();
vi.mock("../../config-sync/engine.ts", () => ({
  hash: () => "test",
  Synchronizer: vi.fn().mockImplementation(function () {
    return { exclusive: (fn) => fn(), scan: mockScan };
  }),
}));
vi.mock("../../utils/prisma/index.ts", () => ({
  __esModule: true,
  default: {},
}));
const { synchronizeWrites } = await import("../../config-sync/index.ts");

describe("web configuration saves", () => {
  let previousEnabled: string | undefined, previousDirectory: string | undefined;
  beforeEach(() => {
    previousEnabled = process.env.AGENT_CONFIG_SYNC_ENABLED;
    previousDirectory = process.env.AGENT_CONFIG_SYNC_DIR;
    process.env.AGENT_CONFIG_SYNC_ENABLED = "true";
    process.env.AGENT_CONFIG_SYNC_DIR = "/tmp/config-sync-hook-test";
    mockScan.mockReset().mockResolvedValue({});
  });
  afterEach(() => {
    if (previousEnabled === undefined)
      delete process.env.AGENT_CONFIG_SYNC_ENABLED;
    else process.env.AGENT_CONFIG_SYNC_ENABLED = previousEnabled;
    if (previousDirectory === undefined)
      delete process.env.AGENT_CONFIG_SYNC_DIR;
    else process.env.AGENT_CONFIG_SYNC_DIR = previousDirectory;
  });
  it("reconciles immediately after a web save", async () => {
    const saved = [];
    const model = {
      update: async (value) => {
        saved.push(value);
        return { success: true };
      },
    };
    mockScan.mockImplementation(async () => expect(saved).toEqual(["edit"]));
    synchronizeWrites(model, ["update"]);
    await expect(model.update("edit")).resolves.toEqual({ success: true });
    expect(mockScan).toHaveBeenCalledTimes(1);
  });
  it("preserves a successful database save if the file export fails", async () => {
    const model = { update: async () => ({ success: true }) };
    mockScan.mockRejectedValue(new Error("directory unavailable"));
    synchronizeWrites(model, ["update"]);
    await expect(model.update()).resolves.toEqual({ success: true });
  });
  it("does not re-enter reconciliation for nested saves", async () => {
    const model = {
      inner: async () => "saved",
      outer: async function () {
        return this.inner();
      },
    };
    synchronizeWrites(model, ["inner", "outer"]);
    expect(await model.outer()).toBe("saved");
    expect(mockScan).toHaveBeenCalledTimes(1);
  });
  it("leaves unrelated settings and disabled installations alone", async () => {
    const model = { update: vi.fn(async () => true) };
    synchronizeWrites(model, ["update"], (value) => value === "prompt");
    await model.update("other setting");
    process.env.AGENT_CONFIG_SYNC_ENABLED = "false";
    await model.update("prompt");
    expect(model.update).toBeDefined();
    expect(mockScan).not.toHaveBeenCalled();
  });
});
