import {
  extractConferenceNumber,
  classifyDocId,
} from "../threeGppClassifier.ts";
import { type ListedEntry } from "../threeGppSources.ts";

export type Signal = { signal?: AbortSignal };

type Classification = ReturnType<typeof classifyDocId>;

export type Lookup<K extends Classification["kind"]> = Signal & {
  classification: Extract<Classification, { kind: K }>;
  hint?: string;
  refresh?: boolean;
  inspect?: boolean;
  onProgress?: (update: {
    group: string;
    source: string;
    meeting: string;
    checked: number;
    total: number;
  }) => void;
};

export type FoundFile = {
  url: string;
  relPath: string;
  size?: number | string;
};

type Meeting = ListedEntry & { number: number };

export type ConvertRequest = {
  zipUrl?: string;
  directUrl?: string;
  member?: string;
};

export interface BatchItem {
  url?: string;
  name?: string;
  tdocId?: string;
  meetingHint?: string;
}

export function publicMessage(error: unknown) {
  return error &&
    typeof error === "object" &&
    "publicMessage" in error &&
    typeof error.publicMessage === "string"
    ? error.publicMessage
    : null;
}

export function missingDocument(error: unknown) {
  return (
    !!error &&
    typeof error === "object" &&
    "code" in error &&
    error.code === 22 &&
    "stderr" in error &&
    /404|410/.test(String(error.stderr))
  );
}

export const MAX_DEFAULT_CONFERENCES = 20;

export const MAX_BATCH_ITEMS = 50;

export const BATCH_CONCURRENCY = 5;

export function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw Object.assign(new Error("request_cancelled"), {
      name: "AbortError",
      status: 499,
      publicMessage: "已取消本次查询。",
    });
  }
}

export async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
  signal?: AbortSignal
) {
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  async function next() {
    while (nextIdx < items.length) {
      throwIfAborted(signal);
      const idx = nextIdx++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const runners = Array.from({ length: Math.min(limit, items.length) }, () =>
    next()
  );
  await Promise.all(runners);
  return results;
}

export function sortMeetingEntries(entries: ListedEntry[], docPrefix: string) {
  const parsed = entries
    .filter((e) => e.isDir)
    .map((e) => ({
      ...e,
      number: extractConferenceNumber(e.name, docPrefix),
    }))
    .filter((e): e is Meeting => e.number !== null);

  parsed.sort(
    (a, b) =>
      b.number - a.number ||
      b.name.localeCompare(a.name, "en", { numeric: true })
  );
  return parsed;
}

export function filterConferencesByHint(conferences: Meeting[], hint: string) {
  const clean = String(hint || "").trim();
  if (!clean) return conferences.slice(0, MAX_DEFAULT_CONFERENCES);
  if (/^all$/i.test(clean)) return conferences;

  const numOnly = clean.match(/^#?(\d+)$/);
  if (numOnly) {
    const targetNum = Number(numOnly[1]);
    const exact = conferences.filter((c) => c.number === targetNum);
    return exact;
  }

  const lower = clean.toLowerCase();
  const fuzzy = conferences.filter((c) => c.name.toLowerCase().includes(lower));
  return fuzzy;
}
