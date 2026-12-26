import { readFileSync } from "node:fs";
import { mkdir, readFile, rename, writeFile, rm } from "node:fs/promises";
import { randomUUID, timingSafeEqual } from "node:crypto";
import path from "node:path";
import { feed, type InsightFeed } from "@coregenie/contracts/insights";
import { configuredStorageDir } from "../../utils/paths.mts";

export const beijingDate = (date = new Date()) =>
  new Date(date.getTime() + 8 * 3600000).toISOString().slice(0, 10);
export function mode() {
  const value = process.env.INSIGHTS_MODE;
  return value === "blue" || value === "green" ? value : ("off" as const);
}
function file(name: string) {
  return path.join(configuredStorageDir(), "insights", name);
}
export async function readFeed(): Promise<InsightFeed | null> {
  try {
    return feed.parse(JSON.parse(await readFile(file("feed.json"), "utf8")));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}
export async function saveFeed(data: InsightFeed) {
  const body = JSON.stringify(feed.parse(data));
  await mkdir(file("."), { recursive: true });
  const temp = file(randomUUID() + ".tmp");
  try {
    await writeFile(temp, body, { mode: 0o600 });
    await rename(temp, file("feed.json"));
  } finally {
    await rm(temp, { force: true });
  }
}
export async function boundedBody(response: Response, max: number) {
  if (!response.ok || !response.body)
    throw new Error("HTTP " + response.status);
  const chunks: Buffer[] = [];
  let size = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) throw new Error("Response too large");
      chunks.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel();
  }
  return Buffer.concat(chunks);
}
function syncToken() {
  const location = process.env.INSIGHTS_SYNC_TOKEN_FILE;
  if (!location) return process.env.INSIGHTS_SYNC_TOKEN;
  try {
    return readFileSync(location, "utf8").trim();
  } catch {
    return undefined;
  }
}
export function syncAllowed(header: string | undefined) {
  const token = syncToken();
  if (mode() !== "blue" || !token || token.length < 32 || !header) return false;
  const expected = Buffer.from("Bearer " + token);
  const actual = Buffer.from(header);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
export async function pullFeed() {
  if (mode() !== "green") throw new Error("Pull requires green mode");
  const token = syncToken();
  const url = new URL(process.env.INSIGHTS_BLUE_URL || "");
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    !token ||
    token.length < 32
  )
    throw new Error("Invalid sync settings");
  const response = await fetch(new URL("/api/insights/export", url.origin), {
    headers: { Authorization: "Bearer " + token },
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  });
  const next = feed.parse(
    JSON.parse((await boundedBody(response, 8000000)).toString())
  );
  const current = await readFeed();
  if (current && next.publishedAt <= current.publishedAt) return;
  if (!next.articles.length && current?.articles.length)
    throw new Error("Empty snapshot");
  await saveFeed(next);
}

let syncFailed = false;
export function syncIssue() {
  return syncFailed;
}
export function startInsightsSync() {
  if (mode() !== "green") return;
  async function poll() {
    try {
      await pullFeed();
      syncFailed = false;
    } catch (error) {
      syncFailed = true;
      console.warn(
        "[insights] pull failed, retaining local copy",
        error instanceof Error ? error.name : "unknown"
      );
    } finally {
      setTimeout(() => void poll(), 30 * 60 * 1000).unref();
    }
  }
  void poll();
}
