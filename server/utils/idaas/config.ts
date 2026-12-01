import fs from "node:fs";
interface Config {
  redirectUri: string;
  environment: "production" | "beta";
  clientId: string;
  clientSecret: string;
  origin: string;
  baseUrl: string;
  pkce?: boolean;
  bindings?: { tenantId: string; employeeNumber: string; username: string }[];
}
let cached: Config | undefined;

function oauthOnly() {
  return process.env.COREGENIE_AUTH_MODE === "idaas";
}

function getConfig() {
  if (!oauthOnly()) return null;
  if (cached) return cached;
  const file = process.env.COREGENIE_IDAAS_CONFIG_FILE;
  if (!file) throw new Error("Missing IDaaS configuration file");
  const config = JSON.parse(fs.readFileSync(file, "utf8"));
  const callback = new URL(config.redirectUri);
  if (
    !["http:", "https:"].includes(callback.protocol) ||
    callback.username ||
    callback.password ||
    callback.search ||
    callback.hash ||
    callback.pathname !== "/api/auth/idaas/callback" ||
    !config.clientId ||
    !config.clientSecret ||
    !["production", "beta"].includes(config.environment)
  )
    throw new Error("Invalid IDaaS configuration");
  cached = {
    ...config,
    origin: callback.origin,
    baseUrl:
      config.environment === "production"
        ? "https://uniportal.huawei.com"
        : "https://uniportal-beta.huawei.com",
  };
  return cached;
}

export { oauthOnly, getConfig };
