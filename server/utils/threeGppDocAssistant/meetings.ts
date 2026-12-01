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
  type DirectorySource,
  type ListedEntry,
} from "../threeGppSources.ts";
import {
  type Signal,
  throwIfAborted,
  sortMeetingEntries,
  filterConferencesByHint,
} from "./common.ts";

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
  item: ListedEntry,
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
    let rootFiles = [];
    try {
      rootFiles = await listFromSource(source, meetingRel, { signal });
    } catch (err) {
      if (isAbortError(err)) throw err;
      continue;
    }

    const agendaFiles = [];
    const chairNoteFiles = [];
    const reportFiles = [];

    for (const item of rootFiles) {
      if (item.isDir) continue;
      const lower = item.name.toLowerCase();
      if (/tdocsbyagenda|agenda/i.test(lower)) {
        agendaFiles.push(item);
      }
      if (/chair.*note|chairman.*note|chair_note/i.test(lower)) {
        chairNoteFiles.push(item);
      }
    }

    // Check Agenda/ subfolder if no agenda in root
    const agendaDir = rootFiles.find(
      (e) => e.isDir && /^agenda$/i.test(e.name)
    );
    if (agendaDir) {
      try {
        const sub = await listFromSource(source, agendaDir.relPath, { signal });
        for (const item of sub) {
          if (item.isDir) continue;
          const lower = item.name.toLowerCase();
          if (/tdocsbyagenda|agenda/i.test(lower) || /\.html?$/i.test(lower)) {
            agendaFiles.push(item);
          }
          if (/chair.*note|chairman.*note/i.test(lower)) {
            chairNoteFiles.push(item);
          }
        }
      } catch (err) {
        if (isAbortError(err)) throw err;
      }
    }

    // RAN1 special case (or any WG with Report/ folder): Minutes_report* & chair notes
    const reportDir = rootFiles.find(
      (e) => e.isDir && /^report$/i.test(e.name)
    );
    if (reportDir) {
      try {
        const sub = await listFromSource(source, reportDir.relPath, { signal });
        for (const item of sub) {
          if (item.isDir) continue;
          const lower = item.name.toLowerCase();
          if (/minutes_report|report/i.test(lower)) {
            reportFiles.push(item);
          }
          if (/chair.*note|chairman.*note/i.test(lower)) {
            chairNoteFiles.push(item);
          }
        }
      } catch (err) {
        if (isAbortError(err)) throw err;
      }
    }

    // Check Inbox/Docs lightly if no chair notes found yet and chair keyword specified
    if (!chairNoteFiles.length) {
      const inboxDir = rootFiles.find(
        (e) => e.isDir && /^inbox$/i.test(e.name)
      );
      if (inboxDir) {
        try {
          const sub = await listFromSource(source, inboxDir.relPath, {
            signal,
          });
          for (const item of sub) {
            if (item.isDir) continue;
            if (/chair.*note|chairman.*note/i.test(item.name)) {
              chairNoteFiles.push(item);
            }
          }
        } catch (err) {
          if (isAbortError(err)) throw err;
        }
      }
    }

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
          .slice(0, 12)
          .map((f) => decorateFileItem(f, source, route.wgKey))
      ),
      Promise.all(
        chairNoteFiles
          .slice(0, 20)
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
