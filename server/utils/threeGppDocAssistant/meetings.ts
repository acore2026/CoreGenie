import AdmZip from "adm-zip";
import ExcelJS from "exceljs";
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
  isCsvIndex?: boolean;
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

function isMeetingDocFile(name: string) {
  if (!name || name.startsWith("~$") || name.startsWith(".")) return false;
  return /\.(?:html?|docx?|rtf|pdf|zip|xlsx?|pptx?|csv)$/i.test(name);
}

function isAgendaCsvFile(name: string) {
  return /^agenda\.csv$/i.test(name);
}

async function parseTdocListMetadata(
  buffer: Buffer
): Promise<ParsedTdocListRow[]> {
  const zip = new AdmZip(buffer);
  const totalSize = zip
    .getEntries()
    .reduce((sum, entry) => sum + entry.header.size, 0);
  if (totalSize > MAX_TDOC_LIST_UNZIPPED_BYTES) return [];

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Uint8Array.from(buffer).buffer);

  for (const sheet of workbook.worksheets) {
    const maxHeaderRow = Math.min(sheet.rowCount, 20);
    for (let headerRow = 1; headerRow <= maxHeaderRow; headerRow++) {
      const columns = new Map<string, number>();
      sheet.getRow(headerRow).eachCell((cell, col) => {
        const text = cleanCellText(cell.text).toLowerCase();
        if (text) columns.set(text, col);
      });
      if (
        !columns.has("tdoc") ||
        !columns.has("title") ||
        !columns.has("type")
      ) {
        continue;
      }

      const rows: ParsedTdocListRow[] = [];
      const seen = new Set<string>();
      for (let rowNum = headerRow + 1; rowNum <= sheet.rowCount; rowNum++) {
        const row = sheet.getRow(rowNum);
        const at = (name: string) => {
          const col = columns.get(name);
          return col === undefined ? "" : cleanCellText(row.getCell(col).text);
        };
        const tdoc = at("tdoc").toUpperCase();
        if (!tdoc || seen.has(tdoc)) continue;
        seen.add(tdoc);
        rows.push({
          tdoc,
          title: at("title"),
          source: at("source"),
          type: at("type").toLowerCase(),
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
  const rows = await parseTdocListMetadata(buffer);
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
        agendaFiles.push({ ...item, isCsvIndex: isAgendaCsvFile(item.name) });
      }
      if (/chair.*note|chairman.*note|chair_note/i.test(lower)) {
        chairNoteFiles.push(item);
      }
    }

    // Check Agenda/ subfolder (includes Session Plan, Meeting Agenda zips, TdocsByAgenda, etc.)
    const agendaDir = rootFiles.find(
      (e) => e.isDir && /^agenda$/i.test(e.name)
    );
    if (agendaDir) {
      try {
        const sub = await listFromSource(source, agendaDir.relPath, { signal });
        for (const item of sub) {
          if (item.isDir || !isMeetingDocFile(item.name)) continue;
          const lower = item.name.toLowerCase();
          if (/chair.*note|chairman.*note|chair_note/i.test(lower)) {
            chairNoteFiles.push(item);
          } else {
            agendaFiles.push({
              ...item,
              isCsvIndex: isAgendaCsvFile(item.name),
            });
          }
        }
      } catch (err) {
        if (isAbortError(err)) throw err;
      }
    }

    // Check Report/ subfolder: Minutes_report*, Draft meeting report, and chair notes
    const reportDir = rootFiles.find(
      (e) => e.isDir && /^report$/i.test(e.name)
    );
    if (reportDir) {
      try {
        const sub = await listFromSource(source, reportDir.relPath, { signal });
        for (const item of sub) {
          if (item.isDir || !isMeetingDocFile(item.name)) continue;
          const lower = item.name.toLowerCase();
          if (/minutes_report|report/i.test(lower)) {
            reportFiles.push(item);
          }
          if (/chair.*note|chairman.*note|chair_note/i.test(lower)) {
            chairNoteFiles.push(item);
          }
        }
      } catch (err) {
        if (isAbortError(err)) throw err;
      }
    }

    // Check Inbox/ and Inbox/ChairNotes (or INBOX/Chair_Notes) for chair notes
    let inboxChairEntries: ListedEntry[] = [];
    const inboxDir = rootFiles.find((e) => e.isDir && /^inbox$/i.test(e.name));
    if (inboxDir) {
      try {
        const sub = await listFromSource(source, inboxDir.relPath, {
          signal,
        });
        for (const item of sub) {
          if (item.isDir) continue;
          if (
            isMeetingDocFile(item.name) &&
            /chair.*note|chairman.*note|chair_note/i.test(item.name)
          ) {
            chairNoteFiles.push(item);
          }
        }
        const chairNotesSubdir = sub.find(
          (e) => e.isDir && /^chair[_ -]?notes?$/i.test(e.name)
        );
        if (chairNotesSubdir) {
          try {
            const notes = await listFromSource(
              source,
              chairNotesSubdir.relPath,
              { signal }
            );
            inboxChairEntries = notes.filter(
              (item) => !item.isDir && isMeetingDocFile(item.name)
            );
            chairNoteFiles.push(...inboxChairEntries);
          } catch (err) {
            if (isAbortError(err)) throw err;
          }
        }
      } catch (err) {
        if (isAbortError(err)) throw err;
      }
    }

    // For WGs like CT1/CT3/CT4 where Agenda/ only has agenda.csv (or Report/ is empty),
    // resolve official agenda & report TDocs from Docs/TDoc_List_Meeting_*.xlsx.
    const hasFormalAgenda = agendaFiles.some((f) => !f.isCsvIndex);
    const needsFormalReports = !reportFiles.length;
    const docsDir = rootFiles.find((e) => e.isDir && /^docs$/i.test(e.name));
    if (docsDir && (!hasFormalAgenda || needsFormalReports)) {
      try {
        const docsEntries = await listFromSource(source, docsDir.relPath, {
          signal,
        });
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

          // Enrich ChairNotes entries that correspond to numbered TDocs with their official title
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

            if (!hasFormalAgenda && row.type === "agenda") {
              agendaFiles.push({
                ...matchedFile,
                tdoc: row.tdoc,
                title: row.title || undefined,
                docSource: row.source || undefined,
                isCsvIndex: false,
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
        Number(Boolean(a.isCsvIndex)) - Number(Boolean(b.isCsvIndex)) ||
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
