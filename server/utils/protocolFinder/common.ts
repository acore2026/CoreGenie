import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { storageRoot } from "../protocolFinderPdf/index.ts";
import { parseSpecNumber } from "../threeGppClassifier.ts";
import { getMirrorConfig } from "../threeGppSources.ts";
import { serverRoot } from "../paths.mts";

const exec = promisify(execFile);

export type Spec = ReturnType<typeof parseQuery>;

export type Cache = Awaited<ReturnType<typeof createCacheHelpers>>;

export interface ReleaseEntry {
  version: string;
  source: string;
  date?: string;
  folder?: string;
  zipSize?: string;
  zipName?: string;
  zipUrl?: string;
  mirrored?: boolean;
}

export interface StoredIndex {
  entries: ReleaseEntry[];
  checked: string;
  missing?: boolean;
  archiveId?: string;
  archiveDir?: string;
}

export interface ArchiveIndex {
  found: boolean;
  archiveId?: string;
  archiveDir?: string;
  entries?: ReleaseEntry[];
  checked?: string;
  warning?: string;
  error?: unknown;
}

export interface Study {
  group: string;
  project: string;
  byNumber: Map<string, { title: string }>;
}

export interface SpecRequest {
  q: string;
  v?: string;
  rel?: string | number;
  refresh?: string;
  signal?: AbortSignal;
}

export type MemberRequest = Pick<SpecRequest, "q" | "v"> & { member: string };

const USER_AGENT = "Mozilla/5.0 AnythingLLM-Agent/1.0";

export const titles: Record<string, string> = {
  "38.413": "NG Application Protocol (NGAP)",
  "29.501": "Principles and Guidelines for Services Definition",
  "38.901": "Study on channel model for frequencies from 0.5 to 100 GHz",
  "38.523-3": "UE conformance specification · Protocol test suites",
  "23.501": "System architecture for the 5G System (5GS)",
  "23.502": "Procedures for the 5G System (5GS)",
};

let officialKiCache: Map<string, Study> | null = null;

export async function loadOfficialKiMap() {
  if (officialKiCache) return officialKiCache;
  const map = new Map<string, Study>();
  try {
    const file = path.resolve(
      serverRoot,
      "../agent-config/references/3gpp-official-ki.json"
    );
    const data = JSON.parse(await fs.readFile(file, "utf8"));
    for (const study of data.studies || []) {
      if (!study?.spec) continue;
      const byNumber = new Map<string, { title: string }>();
      for (const entry of study.entries || []) {
        if (entry?.number) byNumber.set(String(entry.number), entry);
      }
      map.set(study.spec, {
        group: study.group || "",
        project: study.project || "",
        byNumber,
      });
    }
  } catch {
    // Optional enrichment file; ignore if unavailable.
  }
  officialKiCache = map;
  return map;
}

export function invalid(publicMessage: string, status = 400) {
  return Object.assign(new Error(publicMessage), { publicMessage, status });
}

export function compareVersionsDesc(a: string, b: string) {
  const pa = String(a || "")
    .split(".")
    .map(Number);
  const pb = String(b || "")
    .split(".")
    .map(Number);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const diff = (pb[i] || 0) - (pa[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function parseQuery(q: string, v?: string) {
  if (
    typeof q !== "string" ||
    q.length > 100 ||
    (v !== undefined &&
      (typeof v !== "string" || !/^\d{1,2}\.\d{1,2}\.\d{1,2}$/.test(v)))
  )
    throw invalid(
      "请输入有效的规范编号或文件名，例如 38.413-i60 或 23.801-01。"
    );

  const parsed = parseSpecNumber(q);
  if (!parsed)
    throw invalid(
      "请输入有效的规范编号或文件名，例如 38.413-i60 或 23.801-01。"
    );

  const { kind, series, num, requestedVersion } = parsed;
  const numParts = num.split("-");
  const item = numParts[0];
  const rawPart = numParts.length > 1 ? numParts.slice(1).join("-") : "";
  const isSinglePart = numParts.length === 2;
  const partNumeric = isSinglePart ? String(Number(rawPart)) : rawPart;
  const partPadded = isSinglePart ? rawPart.padStart(2, "0") : rawPart;
  const id = series + "." + num;
  const etsiId = series + "." + item + (partNumeric ? "-" + partNumeric : "");
  const number = "1" + series + item;
  const key = number + (isSinglePart ? partPadded : "");
  const base = Math.floor(Number(number) / 100) * 100;

  const archiveIds = isSinglePart
    ? [
        ...new Set([
          `${series}.${item}-${rawPart}`,
          `${series}.${item}-${partPadded}`,
          `${series}.${item}-${partNumeric}`,
        ]),
      ]
    : [`${series}.${num}`];

  return {
    kind,
    series,
    item,
    num,
    rawPart,
    partNumeric,
    partPadded,
    id,
    etsiId,
    number,
    key,
    base,
    requested: requestedVersion,
    ver: parsed.ver,
    archiveIds,
    parsedSpec: parsed,
  };
}

export async function directory(url: string, signal?: AbortSignal) {
  const proxy = getMirrorConfig().proxyUrl;
  return (
    await exec(
      "curl",
      [
        "-fsS",
        "--max-time",
        "15",
        "-A",
        USER_AGENT,
        ...(proxy ? ["--proxy", proxy] : []),
        url,
      ],
      {
        maxBuffer: 8 * 1024 * 1024,
        signal,
      }
    )
  ).stdout;
}

export function isHttpMissing(error: unknown) {
  return Boolean(
    error &&
    typeof error === "object" &&
    "code" in error &&
    error.code === 22 &&
    "stderr" in error &&
    /(?:403|404)/.test(String(error.stderr || ""))
  );
}

export function guessSpecType(spec: Spec) {
  if (spec.kind) return spec.kind;
  return Number(spec.item) >= 700 ? "TR" : "TS";
}

export async function createCacheHelpers() {
  const cache = storageRoot();
  await fs.mkdir(cache, { recursive: true });
  async function read<T>(name: string): Promise<T | null> {
    try {
      return JSON.parse(await fs.readFile(path.join(cache, name), "utf8"));
    } catch {
      return null;
    }
  }
  async function save(name: string, value: unknown) {
    const file = path.join(cache, name);
    const tmp = file + "." + randomUUID();
    await fs.writeFile(tmp, JSON.stringify(value));
    await fs.rename(tmp, file);
  }
  return { read, save };
}
