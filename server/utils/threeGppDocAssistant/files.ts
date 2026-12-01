import path from "node:path";
import * as pdfTools from "../protocolFinderPdf/index.ts";
import { invalid } from "../threeGppClassifier.ts";
import { assertAllowedThreeGppUrl } from "../threeGppSources.ts";
import {
  type Signal,
  type FoundFile,
  type ConvertRequest,
  publicMessage,
  throwIfAborted,
} from "./common.ts";

async function inspectZipMembers(found: FoundFile, { signal }: Signal = {}) {
  const { wordMaxBytes } = pdfTools.getConfig();
  const maxMb = Math.round(wordMaxBytes / 1024 / 1024);

  throwIfAborted(signal);
  const { entries: rawEntries, totalSize } = await pdfTools.inspectRemoteZip(
    found.url,
    { allowAnyFtp: true, signal }
  );

  const archiveId = `doc:${new URL(found.url).href}`;
  const zipName = path.posix.basename(found.relPath);
  const members = [];

  for (const raw of rawEntries) {
    const isWord = /\.(docx?|rtf)$/i.test(raw.name);
    const isPdf = /\.pdf$/i.test(raw.name);
    const tooLarge = isWord && raw.uncompressedSize > wordMaxBytes;
    const methodSupported = raw.method === 0 || raw.method === 8;
    const convertible = isWord && !tooLarge && methodSupported;

    let reason;
    if (!isWord && !isPdf) reason = "非 Word/PDF 文件，可直接下载查看。";
    else if (tooLarge)
      reason = `文件超过 ${maxMb} MB 转换上限，请直接下载查看。`;
    else if (!methodSupported) reason = "暂不支持该压缩格式，请直接下载原包。";

    const hash = pdfTools.pdfCacheKey(archiveId, zipName, raw.name);
    const filename = pdfTools.displayPdfFilename(raw.name);
    const view = convertible
      ? await pdfTools.getJobView(hash, filename)
      : { status: isPdf ? "pdf" : "unsupported", cached: false };

    members.push({
      name: raw.name,
      size: raw.uncompressedSize,
      compressedSize: raw.compressedSize,
      isWord,
      isPdf,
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

  return { totalSize, members };
}

export async function inspectIfAvailable(
  hit: FoundFile,
  signal?: AbortSignal,
  inspect = true
) {
  if (inspect && /\.zip$/i.test(hit.relPath)) {
    try {
      return await inspectZipMembers(hit, { signal });
    } catch (err) {
      throwIfAborted(signal);
      return {
        totalSize: hit.size || 0,
        members: [],
        warning: publicMessage(err) || "暂时无法列出包内文件，可以先下载原包。",
      };
    }
  }
  return { totalSize: hit.size || 0, members: [] };
}

export async function convertDocFile({
  zipUrl,
  directUrl,
  member,
}: ConvertRequest) {
  if (directUrl) {
    const { url: safeUrl } = assertAllowedThreeGppUrl(directUrl);
    const name = path.posix.basename(
      decodeURIComponent(new URL(safeUrl).pathname)
    );
    return pdfTools.startConversion({
      archiveId: `direct:${safeUrl}`,
      zipName: name,
      directUrl: safeUrl,
      allowAnyFtp: true,
      entry: { name, uncompressedSize: 0, compressedSize: 0 },
    });
  }

  if (!zipUrl || !member) {
    throw invalid("请提供文档地址与目标文件名。");
  }
  const { url: safeUrl } = assertAllowedThreeGppUrl(zipUrl);
  const inspected = await pdfTools.inspectRemoteZip(safeUrl, {
    allowAnyFtp: true,
  });
  const target = (inspected.entries || []).find((m) => m.name === member);
  if (!target) throw invalid("压缩包中未找到该文档。", 404);
  const zipName = path.posix.basename(
    decodeURIComponent(new URL(safeUrl).pathname)
  );
  return pdfTools.startConversion({
    archiveId: `doc:${safeUrl}`,
    zipName,
    zipUrl: safeUrl,
    allowAnyFtp: true,
    entry: target,
  });
}

export async function getDocConvertStatus({
  zipUrl,
  directUrl,
  member,
}: ConvertRequest) {
  if (directUrl) {
    const { url: safeUrl } = assertAllowedThreeGppUrl(directUrl);
    const name = path.posix.basename(
      decodeURIComponent(new URL(safeUrl).pathname)
    );
    const hash = pdfTools.pdfCacheKey(`direct:${safeUrl}`, name, name);
    return pdfTools.getJobView(hash, pdfTools.displayPdfFilename(name));
  }
  if (!zipUrl || !member) throw invalid("缺少查询参数。");
  const { url: safeUrl } = assertAllowedThreeGppUrl(zipUrl);
  const zipName = path.posix.basename(
    decodeURIComponent(new URL(safeUrl).pathname)
  );
  const hash = pdfTools.pdfCacheKey(`doc:${safeUrl}`, zipName, member);
  return pdfTools.getJobView(hash, pdfTools.displayPdfFilename(member));
}

export async function extractDocMember({
  zipUrl,
  member,
  signal,
}: ConvertRequest & Signal) {
  if (!zipUrl || !member) throw invalid("缺少压缩包地址或文件名。");
  throwIfAborted(signal);
  const { url: safeUrl } = assertAllowedThreeGppUrl(zipUrl);
  const inspected = await pdfTools.inspectRemoteZip(safeUrl, {
    allowAnyFtp: true,
    signal,
  });
  const target = (inspected.entries || []).find((m) => m.name === member);
  if (!target) throw invalid("压缩包中未找到该文件。", 404);
  const buffer = await pdfTools.extractMemberBuffer({
    zipUrl: safeUrl,
    entry: target,
    allowAnyFtp: true,
    signal,
  });
  const baseName =
    path.posix.basename(target.name).replace(/[^A-Za-z0-9._-]+/g, "_") ||
    "document";
  return { buffer, filename: baseName };
}
