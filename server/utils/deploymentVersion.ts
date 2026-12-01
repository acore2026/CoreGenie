import { readFileSync } from "node:fs";
import path from "node:path";
import { serverRoot } from "./paths.mts";

export function getDeploymentVersion(): string | null {
  if (process.env.NODE_ENV !== "development")
    return process.env.DEPLOYMENT_VERSION || null;
  const { version } = JSON.parse(
    readFileSync(path.resolve(serverRoot, "../package.json"), "utf8")
  );
  return typeof version === "string" ? version : null;
}
export function getAnythingLLMUserAgent() {
  return `AnythingLLM/${getDeploymentVersion() || "unknown"}`;
}
