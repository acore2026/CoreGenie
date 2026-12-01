import AdmZip from "adm-zip";
import { load as loadXml } from "cheerio";
import * as pdfTools from "../protocolFinderPdf/index.ts";
import {
  invalid,
  resolveWgRoute,
  tdocPrefixFromWgKey,
} from "../threeGppClassifier.ts";
import {
  PUBLIC_FTP_BASE,
  isAbortError,
  getActiveSources,
  listFromSource,
  downloadDocument,
  type DirectorySource,
  type ListedEntry,
} from "../threeGppSources.ts";
import {
  type Signal,
  throwIfAborted,
  sortMeetingEntries,
  filterConferencesByHint,
} from "./common.ts";

interface MeetingFileCandidate extends ListedEntry {
  tdoc?: string;
  title?: string;
  docSource?: string;
}

interface ParsedTdocListRow {
  tdoc: string;
  title: string;
  source: string;
  type: string;
}

const MAX_TDOC_LIST_BYTES = 15 * 1024 * 1024;
const MAX_TDOC_LIST_UNZIPPED_BYTES = 64 * 1024 * 1024;
const TDOC_LIST_CACHE_TTL_MS = 10 * 60 * 1000;
const tdocListCache = new Map<
  string,
  { expires: number; rows: ParsedTdocListRow[] }
>();

const cleanCellText = (value: unknown) =>
  String(value || "")
    .replace(/\s+/g, " ")
    .trim();

function isAgendaCsvFile(name: string) {
  return /^agenda\.csv$/i.test(name);
}

function isMeetingDocFile(name: string) {
  if (!name || name.startsWith("~$") || name.startsWith(".")) return false;
  if (isAgendaCsvFile(name)) return false;
  return /\.(?:html?|docx?|rtf|pdf|zip|xlsx?|pptx?|csv)$/i.test(name);
}

function excelColToIndex(ref: string): number {
  const letters = ref.replace(/\d+$/, "").toUpperCase();
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return col;
}

function parseTdocListMetadata(buffer: Buffer): ParsedTdocListRow[] {
  const zip = new AdmZip(buffer);
  const entries = zip.getEntries();
  const totalSize = entries.reduce((sum, entry) => sum + entry.header.size, 0);
  if (totalSize > MAX_TDOC_LIST_UNZIPPED_BYTES) return [];

  // Read shared string table once (fast XML mode, avoids ExcelJS style/hyperlink overhead)
  const sharedStrings: string[] = [];
  const ssEntry = zip.getEntry("xl/sharedStrings.xml");
  if (ssEntry) {
    const $ss = loadXml(ssEntry.getData().toString("utf8"), { xmlMode: true });
    $ss("si").each((_, si) => {
      sharedStrings.push(cleanCellText($ss(si).find("t").text()));
    });
  }

  const sheetEntries = entries
    .filter((e) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(e.entryName))
    .sort((a, b) =>
      a.entryName.localeCompare(b.entryName, "en", { numeric: true })
    );

  for (const sheetEntry of sheetEntries) {
    const $ = loadXml(sheetEntry.getData().toString("utf8"), { xmlMode: true });
    const rowNodes = $("sheetData > row").toArray();
    if (!rowNodes.length) continue;

    const readRowCells = (rowNode: (typeof rowNodes)[number]) => {
      const cells = new Map<number, string>();
      let fallbackCol = 1;
      $(rowNode)
        .children("c")
        .each((_, c) => {
          const $c = $(c);
          const ref = $c.attr("r") || "";
          const col = ref ? excelColToIndex(ref) : fallbackCol;
          fallbackCol = col + 1;
          const type = $c.attr("t");
          let val = "";
          if (type === "s") {
            const idx = Number.parseInt($c.children("v").text(), 10);
            val = Number.isFinite(idx) ? sharedStrings[idx] || "" : "";
          } else if (type === "inlineStr") {
            val = cleanCellText($c.find("t").text());
          } else {
            val = cleanCellText($c.children("v").text());
          }
          if (val) cells.set(col, val);
        });
      return cells;
    };

    const maxHeaderScan = Math.min(rowNodes.length, 20);
    for (let h = 0; h < maxHeaderScan; h++) {
      const headerCells = readRowCells(rowNodes[h]);
      const columns = new Map<string, number>();
      for (const [col, text] of headerCells.entries()) {
        columns.set(text.toLowerCase(), col);
      }
      if (
        !columns.has("tdoc") ||
        !columns.has("title") ||
        !columns.has("type")
      ) {
        continue;
      }

      const tdocCol = columns.get("tdoc")!;
      const titleCol = columns.get("title")!;
      const sourceCol = columns.get("source");
      const typeCol = columns.get("type")!;

      const rows: ParsedTdocListRow[] = [];
      const seen = new Set<string>();
      for (let i = h + 1; i < rowNodes.length; i++) {
        const cells = readRowCells(rowNodes[i]);
        const tdoc = (cells.get(tdocCol) || "").toUpperCase();
        if (!tdoc || seen.has(tdoc)) continue;
        seen.add(tdoc);
        rows.push({
          tdoc,
          title: cells.get(titleCol) || "",
          source: sourceCol !== undefined ? cells.get(sourceCol) || "" : "",
          type: (cells.get(typeCol) || "").toLowerCase(),
        });
      }
      return rows;
    }
  }
  return [];
}

async function loadMeetingTdocListRows(
  listEntry: ListedEntry,
  signal?: AbortSignal
): Promise<ParsedTdocListRow[]> {
  const cacheKey = listEntry.localPath || listEntry.url;
  const cached = tdocListCache.get(cacheKey);
  if (cached && cached.expires > Date.now()) {
    return cached.rows;
  }

  const buffer = await downloadDocument(listEntry.url, {
    signal,
    maxBytes: MAX_TDOC_LIST_BYTES,
  });
  const rows = parseTdocListMetadata(buffer);
  tdocListCache.set(cacheKey, {
    expires: Date.now() + TDOC_LIST_CACHE_TTL_MS,
    rows,
  });
  while (tdocListCache.size > 64) {
    const first = tdocListCache.keys().next();
    if (first.done) break;
    tdocListCache.delete(first.value);
  }
  return rows;
}

function indexEntriesByTdoc(entries: ListedEntry[]) {
  const map = new Map<string, ListedEntry>();
  for (const entry of entries) {
    if (entry.isDir) continue;
    const stem = entry.name.replace(/\.[^.]+$/, "").toUpperCase();
    if (!map.has(stem) || /\.zip$/i.test(entry.name)) {
      map.set(stem, entry);
    }
  }
  return map;
}

function dedupeCandidates(items: MeetingFileCandidate[]) {
  const byUrl = new Map<string, MeetingFileCandidate>();
  for (const item of items) {
    const existing = byUrl.get(item.url);
    if (!existing) {
      byUrl.set(item.url, item);
    } else if (!existing.title && item.title) {
      byUrl.set(item.url, { ...existing, ...item });
    }
  }
  return [...byUrl.values()];
}

async function safeListDir(
  source: DirectorySource,
  dir: ListedEntry | undefined,
  signal?: AbortSignal
): Promise<ListedEntry[]> {
  if (!dir) return [];
  try {
    return await listFromSource(source, dir.relPath, { signal });
  } catch (err) {
    if (isAbortError(err)) throw err;
    return [];
  }
}

export async function listWgMeetings({
  group = "",
  refresh = false,
  signal,
}: Signal & { group?: string; refresh?: boolean } = {}) {
  const route = resolveWgRoute(group ?? "");
  if (!route) {
    throw invalid("请选择有效的工作组（如 SA2、RAN1、CT4）。");
  }
  const docPrefix = tdocPrefixFromWgKey(route.wgKey);
  const sources = getActiveSources();
  let lastError = null;

  for (const source of sources) {
    throwIfAborted(signal);
    try {
      const entries = await listFromSource(source, route.wgPath, {
        signal,
        refresh,
      });
      const meetings = sortMeetingEntries(entries, docPrefix).map((m) => ({
        id: m.name,
        number: m.number,
        label: `${route.wgKey}#${m.number} · ${m.name}`,
        url: m.url,
        relPath: m.relPath,
      }));
      if (meetings.length > 0) {
        return {
          group: route.wgKey,
          wgPath: route.wgPath,
          sourceId: source.id,
          sourceLabel: source.label,
          meetings,
        };
      }
    } catch (err) {
      if (isAbortError(err)) throw err;
      lastError = err;
    }
  }

  throw invalid(
    lastError
      ? `暂时无法读取 ${route.wgKey} 会议列表，请稍后重试。`
      : `未找到 ${route.wgKey} 的会议目录。`,
    502
  );
}

async function decorateFileItem(
  item: MeetingFileCandidate,
  source: DirectorySource,
  groupKey: string
) {
  const lower = item.name.toLowerCase();
  const isWord = /\.(docx?|rtf)$/i.test(lower);
  const isHtml = /\.html?$/i.test(lower);
  const isPdf = /\.pdf$/i.test(lower);
  const isZip = /\.zip$/i.test(lower);

  const archiveId = `direct:${new URL(item.url).href}`;
  const hash = isWord
    ? pdfTools.pdfCacheKey(archiveId, item.name, item.name)
    : null;
  const pdfFilename = isWord ? pdfTools.displayPdfFilename(item.name) : null;
  const view =
    hash && pdfFilename ? await pdfTools.getJobView(hash, pdfFilename) : null;

  return {
    name: item.name,
    tdoc: item.tdoc,
    title: item.title,
    url: item.url,
    relPath: item.relPath,
    date: item.date,
    size: item.size,
    group: groupKey,
    sourceLabel: source.label,
    isWord,
    mirrored: source.id !== "public",
    isHtml,
    isPdf,
    isZip,
    convertible: isWord,
    status: view?.status || (isPdf ? "pdf" : "idle"),
    cached: Boolean(view?.cached),
    pdfPath: view?.pdfPath,
    pdfSize: view?.size,
    progress: view?.progress,
    error: view?.error,
  };
}

export async function resolveAgendaAndNotes({
  group,
  meeting,
  chair = "",
  signal,
}: Signal & { group?: string; meeting?: string; chair?: string } = {}) {
  const route = resolveWgRoute(group ?? "");
  if (!route) throw invalid("请选择有效的工作组（如 SA2、RAN1、CT4）。");
  const cleanMeeting = String(meeting || "").trim();
  if (!cleanMeeting) throw invalid("请选择或输入会议号（如 170）。");

  const docPrefix = tdocPrefixFromWgKey(route.wgKey);
  const sources = getActiveSources();
  const chairLower = String(chair || "")
    .trim()
    .toLowerCase();

  for (const source of sources) {
    throwIfAborted(signal);
    let wgEntries;
    try {
      wgEntries = await listFromSource(source, route.wgPath, { signal });
    } catch (err) {
      if (isAbortError(err)) throw err;
      continue;
    }

    const conferences = sortMeetingEntries(wgEntries, docPrefix);
    const targetConf =
      conferences.find(
        (c) => c.name.toLowerCase() === cleanMeeting.toLowerCase()
      ) || filterConferencesByHint(conferences, cleanMeeting)[0];

    if (!targetConf) continue;

    const meetingRel = `${route.wgPath}/${targetConf.name}`;
    let rootFiles: ListedEntry[] = [];
    try {
      rootFiles = await listFromSource(source, meetingRel, { signal });
    } catch (err) {
      if (isAbortError(err)) throw err;
      continue;
    }

    let agendaFiles: MeetingFileCandidate[] = [];
    let chairNoteFiles: MeetingFileCandidate[] = [];
    let reportFiles: MeetingFileCandidate[] = [];

    for (const item of rootFiles) {
      if (item.isDir || !isMeetingDocFile(item.name)) continue;
      const lower = item.name.toLowerCase();
      if (/tdocsbyagenda|agenda/i.test(lower)) {
        agendaFiles.push(item);
      }
      if (/chair.*note|chairman.*note|chair_note/i.test(lower)) {
        chairNoteFiles.push(item);
      }
    }

    const agendaDir = rootFiles.find(
      (e) => e.isDir && /^agenda$/i.test(e.name)
    );
    const reportDir = rootFiles.find(
      (e) => e.isDir && /^report$/i.test(e.name)
    );
    const inboxDir = rootFiles.find((e) => e.isDir && /^inbox$/i.test(e.name));
    const docsDir = rootFiles.find((e) => e.isDir && /^docs$/i.test(e.name));
    const prefetchDocs = Boolean(docsDir && !agendaFiles.length);

    // Fetch Agenda/, Report/, Inbox/ (+ ChairNotes), and Docs/ in parallel to cut latency
    const [agendaSub, reportSub, inboxResult, prefetchedDocs] =
      await Promise.all([
        safeListDir(source, agendaDir, signal),
        safeListDir(source, reportDir, signal),
        (async () => {
          const inboxEntries = await safeListDir(source, inboxDir, signal);
          const chairNotesSubdir = inboxEntries.find(
            (e) => e.isDir && /^chair[_ -]?notes?$/i.test(e.name)
          );
          const chairEntries = await safeListDir(
            source,
            chairNotesSubdir,
            signal
          );
          return { inboxEntries, chairEntries };
        })(),
        prefetchDocs
          ? safeListDir(source, docsDir, signal)
          : Promise.resolve(null),
      ]);

    for (const item of agendaSub) {
      if (item.isDir || !isMeetingDocFile(item.name)) continue;
      const lower = item.name.toLowerCase();
      if (/chair.*note|chairman.*note|chair_note/i.test(lower)) {
        chairNoteFiles.push(item);
      } else {
        agendaFiles.push(item);
      }
    }

    for (const item of reportSub) {
      if (item.isDir || !isMeetingDocFile(item.name)) continue;
      const lower = item.name.toLowerCase();
      if (/minutes_report|report/i.test(lower)) {
        reportFiles.push(item);
      }
      if (/chair.*note|chairman.*note|chair_note/i.test(lower)) {
        chairNoteFiles.push(item);
      }
    }

    for (const item of inboxResult.inboxEntries) {
      if (item.isDir) continue;
      if (
        isMeetingDocFile(item.name) &&
        /chair.*note|chairman.*note|chair_note/i.test(item.name)
      ) {
        chairNoteFiles.push(item);
      }
    }
    const inboxChairEntries = inboxResult.chairEntries.filter(
      (item) => !item.isDir && isMeetingDocFile(item.name)
    );
    chairNoteFiles.push(...inboxChairEntries);

    // For WGs like CT1/CT3/CT4 where Agenda/ has no formal agenda docs (or Report/ is empty),
    // resolve official agenda & report TDocs from Docs/TDoc_List_Meeting_*.xlsx.
    const needsFormalAgenda = !agendaFiles.length;
    const needsFormalReports = !reportFiles.length;
    if (docsDir && (needsFormalAgenda || needsFormalReports)) {
      try {
        const docsEntries =
          prefetchedDocs ?? (await safeListDir(source, docsDir, signal));
        const tdocListEntry =
          docsEntries.find(
            (e) => !e.isDir && /^tdoc_list_meeting_.*\.xlsx$/i.test(e.name)
          ) ||
          docsEntries.find(
            (e) => !e.isDir && /tdoc_list.*\.xlsx$/i.test(e.name)
          );
        if (tdocListEntry) {
          const rows = await loadMeetingTdocListRows(tdocListEntry, signal);
          const rowsByTdoc = new Map(rows.map((r) => [r.tdoc, r]));
          const docsByTdoc = indexEntriesByTdoc(docsEntries);
          const chairByTdoc = indexEntriesByTdoc(inboxChairEntries);

          chairNoteFiles = chairNoteFiles.map((item) => {
            const stem = item.name.replace(/\.[^.]+$/, "").toUpperCase();
            const meta = rowsByTdoc.get(stem);
            if (!meta) return item;
            return {
              ...item,
              tdoc: meta.tdoc,
              title: meta.title || item.title,
              docSource: meta.source || item.docSource,
            };
          });

          for (const row of rows) {
            const matchedFile =
              docsByTdoc.get(row.tdoc) || chairByTdoc.get(row.tdoc);
            if (!matchedFile) continue;

            if (needsFormalAgenda && row.type === "agenda") {
              agendaFiles.push({
                ...matchedFile,
                tdoc: row.tdoc,
                title: row.title || undefined,
                docSource: row.source || undefined,
              });
            } else if (needsFormalReports && row.type === "report") {
              reportFiles.push({
                ...matchedFile,
                tdoc: row.tdoc,
                title: row.title || undefined,
                docSource: row.source || undefined,
              });
            }
          }
        }
      } catch (err) {
        if (isAbortError(err)) throw err;
      }
    }

    agendaFiles = dedupeCandidates(agendaFiles);
    chairNoteFiles = dedupeCandidates(chairNoteFiles);
    reportFiles = dedupeCandidates(reportFiles);

    agendaFiles.sort(
      (a, b) =>
        Number(/tdocsbyagenda/i.test(b.name)) -
          Number(/tdocsbyagenda/i.test(a.name)) ||
        Number(/\.html?$/i.test(b.name)) - Number(/\.html?$/i.test(a.name)) ||
        b.name.localeCompare(a.name, "en", { numeric: true })
    );

    reportFiles.sort(
      (a, b) =>
        Number(/minutes_report/i.test(b.name)) -
          Number(/minutes_report/i.test(a.name)) ||
        b.name.localeCompare(a.name, "en", { numeric: true })
    );

    chairNoteFiles.sort((a, b) => {
      if (chairLower) {
        const am = Number(a.name.toLowerCase().includes(chairLower));
        const bm = Number(b.name.toLowerCase().includes(chairLower));
        if (bm !== am) return bm - am;
      }
      return b.name.localeCompare(a.name, "en", { numeric: true });
    });

    const [agenda, chairNotes, reports] = await Promise.all([
      Promise.all(
        agendaFiles
          .slice(0, 20)
          .map((f) => decorateFileItem(f, source, route.wgKey))
      ),
      Promise.all(
        chairNoteFiles
          .slice(0, 25)
          .map((f) => decorateFileItem(f, source, route.wgKey))
      ),
      Promise.all(
        reportFiles
          .slice(0, 12)
          .map((f) => decorateFileItem(f, source, route.wgKey))
      ),
    ]);

    if (
      !agenda.length &&
      !chairNotes.length &&
      !reports.length &&
      source.id !== "public"
    )
      continue;
    return {
      group: route.wgKey,
      meetingFolder: targetConf.name,
      meetingNumber: targetConf.number,
      meetingUrl: `${PUBLIC_FTP_BASE}${meetingRel}/`,
      sourceLabel: source.label,
      agenda,
      chairNotes,
      reports,
    };
  }

  throw invalid(
    `未找到 ${route.wgKey} 对应的会议目录（${cleanMeeting}），请核对会议号。`,
    404
  );
}
