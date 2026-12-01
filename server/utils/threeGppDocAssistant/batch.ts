import path from "node:path";
import AdmZip from "adm-zip";
import ExcelJS from "exceljs";
import {
  invalid,
  resolveWgRoute,
  tdocPrefixFromWgKey,
  classifyDocId,
  extractTdocIdsFromText,
} from "../threeGppClassifier.ts";
import {
  PUBLIC_FTP_BASE,
  assertAllowedThreeGppUrl,
  isAbortError,
  getActiveSources,
  listFromSource,
  downloadDocument,
  type ListedEntry,
} from "../threeGppSources.ts";
import {
  type Signal,
  type BatchItem,
  publicMessage,
  MAX_BATCH_ITEMS,
  BATCH_CONCURRENCY,
  throwIfAborted,
  runWithConcurrency,
  sortMeetingEntries,
  filterConferencesByHint,
} from "./common.ts";
import { resolveTdoc, resolveWorkshop } from "./lookup.ts";

export async function listBatchItems({
  mode,
  url = "",
  group = "",
  meeting = "",
  signal,
}: Signal & {
  mode?: string;
  url?: string;
  group?: string;
  meeting?: string;
} = {}) {
  if (mode === "url") {
    const { url: safeUrl, isMirror } = assertAllowedThreeGppUrl(url);
    const source = getActiveSources().find((s) =>
      isMirror ? s.id === "http-mirror" : s.id === "public"
    );
    if (!source || source.id === "local-mirror")
      throw invalid("未找到该地址对应的数据源。");
    const relative = decodeURIComponent(
      new URL(safeUrl).pathname.slice(new URL(source.baseUrl).pathname.length)
    );
    let entries: ListedEntry[] = [];
    for (const candidate of isMirror ? [source] : getActiveSources()) {
      try {
        entries = (
          await listFromSource(candidate, relative, { signal })
        ).filter((e) => !e.isDir);
        if (entries.length || candidate.id === "public") break;
      } catch (error) {
        if (isAbortError(error) || candidate === source) throw error;
      }
    }
    const files = entries
      .filter((e) => {
        const name = e.name;
        const isTdocLike =
          name.slice(0, 3).toUpperCase() === "SWS" ||
          name[2] === "-" ||
          /^S3i\d/i.test(name);
        const isDoc = /\.(zip|docx?|pdf|xlsx?)$/i.test(name);
        return isTdocLike || isDoc;
      })
      .map((e) => ({
        name: e.name,
        url: e.url,
        date: e.date,
        size: e.size,
        isTdoc:
          e.name.slice(0, 3).toUpperCase() === "SWS" ||
          e.name[2] === "-" ||
          /^S3i\d/i.test(e.name),
      }));
    return { sourceUrl: safeUrl, files };
  }

  if (mode === "meeting") {
    const route = resolveWgRoute(group ?? "");
    if (!route) throw invalid("请选择有效的工作组。");
    const cleanMeeting = String(meeting || "").trim();
    if (!cleanMeeting) throw invalid("请选择或输入会议号。");
    const docPrefix = tdocPrefixFromWgKey(route.wgKey);
    const sources = getActiveSources();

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

      const files = [];
      const seen = new Set();
      for (const sub of ["Docs", "INBOX"]) {
        const subRel = `${route.wgPath}/${targetConf.name}/${sub}`;
        try {
          const list = await listFromSource(source, subRel, { signal });
          for (const item of list) {
            if (item.isDir || seen.has(item.name.toLowerCase())) continue;
            if (!/\.(zip|docx?|pdf)$/i.test(item.name)) continue;
            seen.add(item.name.toLowerCase());
            files.push({
              name: item.name,
              url: item.url,
              relPath: item.relPath,
              subfolder: sub,
              date: item.date,
              size: item.size,
              isTdoc:
                item.name.slice(0, 3).toUpperCase() === "SWS" ||
                item.name[2] === "-" ||
                /^S3i\d/i.test(item.name),
            });
          }
        } catch (err) {
          if (isAbortError(err)) throw err;
        }
      }
      if (!files.length && source.id !== "public") continue;
      return {
        group: route.wgKey,
        meetingFolder: targetConf.name,
        sourceUrl: `${PUBLIC_FTP_BASE}${route.wgPath}/${targetConf.name}/Docs/`,
        files,
      };
    }

    throw invalid(
      `未找到 ${route.wgKey} 会议 ${cleanMeeting} 的 Docs 目录。`,
      404
    );
  }

  throw invalid("不支持的批量列表模式。");
}

export async function parseBatchExcelBuffer(buffer: Buffer) {
  const workbook = new ExcelJS.Workbook();
  try {
    const expanded = new AdmZip(buffer)
      .getEntries()
      .reduce((sum, entry) => sum + entry.header.size, 0);
    if (expanded > 64 * 1024 * 1024)
      throw invalid("表格解压后超过 64 MB，请缩小表格后重试。", 413);
    await workbook.xlsx.load(Uint8Array.from(buffer).buffer);
  } catch (err) {
    if (publicMessage(err)) throw err;
    throw invalid("无法读取该 Excel 文件，请确认是有效的 .xlsx 表格。");
  }

  const seen = new Set();
  const tdocs: string[] = [];
  const sheets = [];

  for (const sheet of workbook.worksheets) {
    let sheetCount = 0;
    sheet.eachRow((row) => {
      row.eachCell((cell) => {
        const text = String(cell.text || cell.value || "").trim();
        if (!text) return;
        for (const id of extractTdocIdsFromText(text)) {
          const key = id.toUpperCase();
          if (!seen.has(key)) {
            seen.add(key);
            tdocs.push(id);
            sheetCount++;
          }
        }
      });
    });
    if (sheetCount > 0) {
      sheets.push({ name: sheet.name, count: sheetCount });
    }
  }

  return {
    tdocs,
    total: tdocs.length,
    sheets,
  };
}

export async function buildBatchArchive({
  items,
  meetingHint = "",
  signal,
}: Signal & { items?: BatchItem[]; meetingHint?: string } = {}) {
  if (!Array.isArray(items) || items.length === 0) {
    throw invalid("请至少选择一个要下载的文档。");
  }
  if (items.length > MAX_BATCH_ITEMS) {
    throw invalid(
      `单次批量打包最多支持 ${MAX_BATCH_ITEMS} 份文档，请分批下载。`
    );
  }

  const zip = new AdmZip();
  const usedNames = new Set();
  const errors: { item: string; error: string }[] = [];
  let succeeded = 0;
  let totalBytes = 0;

  await runWithConcurrency(
    items,
    BATCH_CONCURRENCY,
    async (item) => {
      throwIfAborted(signal);
      const label = String(
        item?.name || item?.tdocId || item?.url || "document"
      );
      try {
        if (!item || typeof item !== "object")
          throw invalid("无效的下载条目。");
        let downloadUrl = item.url || "";
        let filename = item.name || "";

        if (!downloadUrl && item.tdocId) {
          const c = classifyDocId(item.tdocId);
          if (c.kind === "tdoc") {
            const resolved = await resolveTdoc({
              classification: c,
              hint: item.meetingHint || meetingHint,
              inspect: false,
              signal,
            });
            downloadUrl = resolved.zipUrl;
            filename = resolved.zipName;
          } else if (c.kind === "workshop") {
            const resolved = await resolveWorkshop({
              classification: c,
              signal,
            });
            downloadUrl = resolved.zipUrl;
            filename = resolved.zipName;
          } else {
            throw invalid(`不支持在批量包中按编号自动拉取：${item.tdocId}`);
          }
        }

        const { url: safeUrl } = assertAllowedThreeGppUrl(downloadUrl);
        if (!filename) {
          filename = path.posix.basename(
            decodeURIComponent(new URL(safeUrl).pathname)
          );
        }
        const safeName =
          path.posix
            .basename(String(filename).replace(/\\/g, "/"))
            .replace(/[^\p{L}\p{N} ._-]+/gu, "_")
            .replace(/^\.+/, "")
            .slice(0, 200) || "document";
        let finalName = safeName;
        let suffix = 1;
        while (usedNames.has(finalName.toLowerCase())) {
          const ext = path.posix.extname(safeName);
          const stem = safeName.slice(0, safeName.length - ext.length);
          finalName = `${stem}_${suffix++}${ext}`;
        }
        usedNames.add(finalName.toLowerCase());

        const buf = await downloadDocument(safeUrl, {
          signal,
          maxBytes: 32 * 1024 * 1024,
        });
        if (totalBytes + buf.length > 128 * 1024 * 1024)
          throw invalid("压缩包达到 128 MB，请分批下载。");
        totalBytes += buf.length;
        zip.addFile(finalName, buf);
        succeeded++;
      } catch (err) {
        if (isAbortError(err)) throw err;
        errors.push({
          item: label,
          error: publicMessage(err) || "无法读取源文件，请稍后重试。",
        });
      }
    },
    signal
  );

  if (succeeded === 0) {
    throw invalid(
      `所选文档均未下载成功（${errors[0]?.error || "请检查网络或文档编号"}）。`,
      502
    );
  }

  if (errors.length > 0) {
    const lines = [
      `批量下载汇总：成功 ${succeeded} 份，失败 ${errors.length} 份`,
      "",
      "未成功下载的条目：",
      ...errors.map((e) => `- ${e.item}: ${e.error}`),
    ];
    zip.addFile("_下载结果汇总.txt", Buffer.from(lines.join("\n"), "utf8"));
  }

  const stamp = new Date().toISOString().slice(0, 10);
  return {
    buffer: zip.toBuffer(),
    filename: `3gpp-batch-${stamp}-${succeeded}files.zip`,
    succeeded,
    failed: errors.length,
    total: items.length,
    errors,
  };
}
