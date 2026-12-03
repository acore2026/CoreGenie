import fs from "node:fs";
import { BlockList, isIP } from "node:net";

interface Config {
  environment: "production" | "beta";
  clientId: string;
  clientSecret: string;
  trustedProxies?: BlockList;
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
  if (
    !config.clientId ||
    !config.clientSecret ||
    !["production", "beta"].includes(config.environment)
  )
    throw new Error("Invalid IDaaS configuration");
  const proxyIps: unknown = config.trustedProxyIps ?? [];
  if (!Array.isArray(proxyIps)) throw new Error("Invalid IDaaS proxy list");
  const trustedProxies = new BlockList();
  for (const ip of proxyIps) {
    const family = typeof ip === "string" ? isIP(ip) : 0;
    if (!family) throw new Error("Invalid IDaaS proxy address");
    trustedProxies.addAddress(ip, family === 6 ? "ipv6" : "ipv4");
  }
  cached = {
    environment: config.environment,
    clientId: config.clientId,
    clientSecret: config.clientSecret,
    pkce: config.pkce,
    bindings: config.bindings,
    trustedProxies,
    baseUrl:
      config.environment === "production"
        ? "https://uniportal.huawei.com"
        : "https://uniportal-beta.huawei.com",
  };
  return cached;
}

export { oauthOnly, getConfig };
