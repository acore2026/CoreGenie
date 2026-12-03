import { afterEach, describe, expect, test, vi } from "vitest";

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  const mocked = { readFileSync: vi.fn() };
  return { ...actual, ...mocked, default: { ...actual.default, ...mocked } };
});
import fs from "node:fs";
const { oauthOnly, getConfig } = await import("../../utils/idaas/config.ts");

describe("authentication deployment isolation", () => {
  const originalMode = process.env.COREGENIE_AUTH_MODE;
  const originalFile = process.env.COREGENIE_IDAAS_CONFIG_FILE;
  afterEach(() => {
    for (const [key, value] of Object.entries({
      COREGENIE_AUTH_MODE: originalMode,
      COREGENIE_IDAAS_CONFIG_FILE: originalFile,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    vi.clearAllMocks();
  });
  test.each([undefined, "local"])(
    "mode %s never opens an IDaaS secret file",
    (mode) => {
      if (mode === undefined) delete process.env.COREGENIE_AUTH_MODE;
      else process.env.COREGENIE_AUTH_MODE = mode;
      process.env.COREGENIE_IDAAS_CONFIG_FILE = "/remote-only/config.json";
      expect(oauthOnly()).toBe(false);
      expect(getConfig()).toBeNull();
      expect(fs.readFileSync).not.toHaveBeenCalled();
    }
  );
  test("IDaaS reports a missing configuration path before opening a file", () => {
    process.env.COREGENIE_AUTH_MODE = "idaas";
    delete process.env.COREGENIE_IDAAS_CONFIG_FILE;
    expect(() => getConfig()).toThrow("Missing IDaaS configuration file");
    expect(fs.readFileSync).not.toHaveBeenCalled();
  });
  test("IDaaS requires its own configuration instead of falling back to local login", () => {
    process.env.COREGENIE_AUTH_MODE = "idaas";
    process.env.COREGENIE_IDAAS_CONFIG_FILE = "/missing/idaas.json";
    fs.readFileSync.mockImplementation(() => {
      throw new Error("missing config");
    });
    expect(oauthOnly()).toBe(true);
    expect(() => getConfig()).toThrow("missing config");
  });
  test.each([
    [{}, "aicore.tool.huawei.com"],
    [
      { redirectUri: "https://legacy.test/api/auth/idaas/callback" },
      "legacy.test",
    ],
    [{ hostname: "Primary.Test" }, "primary.test"],
  ])(
    "loads host-specific clients and preserves the primary identity namespace",
    async (legacy, primaryHost) => {
      vi.resetModules();
      const { getConfig } = await import("../../utils/idaas/config.ts");
      process.env.COREGENIE_AUTH_MODE = "idaas";
      process.env.COREGENIE_IDAAS_CONFIG_FILE = "/test/idaas.json";
      fs.readFileSync.mockReturnValue(
        JSON.stringify({
          clientId: "client",
          clientSecret: "secret",
          environment: "beta",
          trustedProxyIps: ["192.0.2.1"],
          secondaryClient: {
            hostname: "secondary.test",
            clientId: "second",
            clientSecret: "second-secret",
          },
          ...legacy,
        })
      );
      const config = getConfig();
      expect(config.baseUrl).toBe("https://uniportal-beta.huawei.com");
      expect(config.trustedProxies.check("192.0.2.1")).toBe(true);
      expect(config.identityClientId).toBe("client");
      expect(Array.from(config.clients.keys())).toEqual([
        primaryHost,
        "secondary.test",
      ]);
      expect(config.clients.get("secondary.test")).toEqual({
        clientId: "second",
        clientSecret: "second-secret",
      });
    }
  );
});
