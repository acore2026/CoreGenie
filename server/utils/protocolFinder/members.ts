import path from "node:path";
import * as pdfTools from "../protocolFinderPdf/index.ts";
import {
  type Study,
  type ReleaseEntry,
  type Cache,
  invalid,
  loadOfficialKiMap,
} from "./common.ts";

type Manifest = Awaited<ReturnType<typeof pdfTools.inspectRemoteZip>> & {
  archiveId: string;
  zipName: string;
  zipUrl: string;
  checked: string;
};

function buildMemberLabel(memberName: string, study: Study | null) {
  const base = path.posix.basename(memberName);
  if (/cover[_-]?s0?5/i.test(base)) return "封面与第 1～5 章（含 KI 定义）";
  if (/_s0?6_00(?:\.|$)/i.test(base)) return "第 6 章总览";
  if (/_s0?7_s0?9(?:\.|$)/i.test(base)) return "第 7～9 章";
  if (/_sAnnexes(?:\.|$)/i.test(base)) return "附录 (Annexes)";

  const kiMatches = [...base.matchAll(/_s0?6_(\d{2})(?=_|\.|$)/gi)];
  if (kiMatches.length && study) {
    const parts = kiMatches.map((m) => {
      const num = String(Number(m[1]));
      const info = study.byNumber.get(num);
      if (!info) return `KI#${num}`;
      return `KI#${num} ${info.title}`;
    });
    return parts.join(" / ");
  }

  if (/(?:^|[_-])clean(?=\.|[_-]|$)/i.test(base)) return "纯净版（无修订标记）";
  if (/(?:^|[_-])rm(?=\.|[_-]|$)/i.test(base))
    return "修订标记版（含修改痕迹）";
  return undefined;
}

function memberSortScore(item: { isWord: boolean; isRevisionMarked: boolean }) {
  if (!item.isWord) return 3;
  if (item.isRevisionMarked) return 2;
  return 1;
}

export async function loadZipManifest(
  archiveId: string,
  entry: ReleaseEntry,
  refresh: string | undefined,
  cache: Cache
) {
  if (!entry.zipUrl || !entry.zipName)
    throw invalid("目录中没有该版本的压缩包。", 404);
  const cacheFile = `3gpp-zip-${archiveId}-${entry.zipName}.json`;
  let manifest = refresh === "1" ? null : await cache.read<Manifest>(cacheFile);
  if (!manifest || manifest.zipUrl !== entry.zipUrl || entry.mirrored) {
    const inspected = await pdfTools.inspectRemoteZip(entry.zipUrl, {
      allowAnyFtp: !!entry.mirrored,
    });
    manifest = {
      archiveId,
      zipName: entry.zipName,
      zipUrl: entry.zipUrl,
      totalSize: inspected.totalSize,
      acceptRanges: inspected.acceptRanges,
      entries: inspected.entries,
      checked: new Date().toISOString(),
    };
    if (!entry.mirrored) await cache.save(cacheFile, manifest);
  }
  return manifest;
}

export async function decorateZipMembers(
  archiveId: string,
  manifest: Manifest
) {
  const { wordMaxBytes } = pdfTools.getConfig();
  const kiMap = await loadOfficialKiMap();
  const study = kiMap.get(archiveId) || null;
  const maxMb = Math.round(wordMaxBytes / 1024 / 1024);

  const decorated = [];
  for (const raw of manifest.entries || []) {
    const isWord = /\.(docx?|rtf)$/i.test(raw.name);
    const base = path.posix.basename(raw.name);
    const isRevisionMarked = /(?:^|[_-])rm(?=\.|[_-]|$)/i.test(base);
    const tooLarge = isWord && raw.uncompressedSize > wordMaxBytes;
    const methodSupported = raw.method === 0 || raw.method === 8;
    const convertible = isWord && !tooLarge && methodSupported;

    let reason;
    if (!isWord) reason = "非 Word 文档，请直接下载 3GPP 原包查看。";
    else if (tooLarge)
      reason = `文件超过 ${maxMb} MB 转换上限，请直接下载 3GPP 原包。`;
    else if (!methodSupported)
      reason = "暂不支持该压缩格式，请直接下载 3GPP 原包。";

    const hash = pdfTools.pdfCacheKey(archiveId, manifest.zipName, raw.name);
    const filename = pdfTools.displayPdfFilename(raw.name);
    const view = convertible
      ? await pdfTools.getJobView(hash, filename)
      : { status: "unsupported", cached: false };

    decorated.push({
      name: raw.name,
      label: buildMemberLabel(raw.name, study),
      size: raw.uncompressedSize,
      compressedSize: raw.compressedSize,
      isWord,
      isRevisionMarked,
      convertible,
      reason,
      hash,
      filename,
      status: view.status,
      cached: Boolean(view.cached),
      pdfPath: "pdfPath" in view ? view.pdfPath : undefined,
      pdfSize: "size" in view ? view.size : undefined,
      progress: "progress" in view ? view.progress : undefined,
      error: "error" in view ? view.error : undefined,
    });
  }

  decorated.sort((a, b) => {
    const scoreDiff = memberSortScore(a) - memberSortScore(b);
    if (scoreDiff !== 0) return scoreDiff;
    return a.name.localeCompare(b.name, "en", { numeric: true });
  });

  return decorated;
}
