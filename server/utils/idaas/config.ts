import fs from "node:fs";
import { BlockList, isIP } from "node:net";
import { z } from "zod";

interface Config {
  environment: "production" | "beta";
  identityClientId: string;
  clients: Map<string, { clientId: string; clientSecret: string }>;
  trustedProxies?: BlockList;
  baseUrl: string;
  pkce?: boolean;
  bindings?: { tenantId: string; employeeNumber: string; username: string }[];
}
const hostname = z
  .string()
  .toLowerCase()
  .regex(/^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/);
const credentials = z.object({
  clientId: z.string().trim().min(1),
  clientSecret: z.string().min(1),
});
const settings = credentials.extend({
  hostname: hostname.optional(),
  redirectUri: z.string().optional(),
  secondaryClient: credentials.extend({ hostname }).optional(),
  environment: z.enum(["production", "beta"]),
  trustedProxyIps: z.array(z.string()).optional(),
  pkce: z.boolean().optional(),
  bindings: z
    .array(
      z.object({
        username: z.string(),
        tenantId: z.string(),
        employeeNumber: z.string(),
      })
    )
    .optional(),
});
let cached: Config | undefined;

function oauthOnly() {
  return process.env.COREGENIE_AUTH_MODE === "idaas";
}

function getConfig() {
  if (!oauthOnly()) return null;
  if (cached) return cached;
  const file = process.env.COREGENIE_IDAAS_CONFIG_FILE;
  if (!file) throw new Error("Missing IDaaS configuration file");
  const parsed = settings.safeParse(JSON.parse(fs.readFileSync(file, "utf8")));
  if (!parsed.success) throw new Error("Invalid IDaaS configuration");
  const config = parsed.data;
  const primaryHost =
    config.hostname ??
    (config.redirectUri
      ? new URL(config.redirectUri).hostname
      : "aicore.tool.huawei.com");
  const clients: Config["clients"] = new Map([
    [
      primaryHost,
      {
        clientId: config.clientId,
        clientSecret: config.clientSecret,
      },
    ],
  ]);
  if (config.secondaryClient) {
    const { hostname, clientId, clientSecret } = config.secondaryClient;
    if (hostname === primaryHost || clientId === config.clientId)
      throw new Error("Duplicate IDaaS client configuration");
    clients.set(hostname, { clientId, clientSecret });
  }
  const trustedProxies = new BlockList();
  for (const ip of config.trustedProxyIps ?? []) {
    const family = isIP(ip);
    if (!family) throw new Error("Invalid IDaaS proxy address");
    trustedProxies.addAddress(ip, family === 6 ? "ipv6" : "ipv4");
  }
  cached = {
    environment: config.environment,
    identityClientId: config.clientId,
    clients,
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
