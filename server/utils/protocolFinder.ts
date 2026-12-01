import * as pdfTools from "./protocolFinderPdf/index.ts";
import {
  type SpecRequest,
  type MemberRequest,
  type ReleaseEntry,
  titles,
  parseQuery,
  loadOfficialKiMap,
  createCacheHelpers,
  compareVersionsDesc,
  guessSpecType,
  invalid,
  isHttpMissing,
  directory,
} from "./protocolFinder/common.ts";
import {
  loadSeriesSubSpecs,
  loadEtsiIndex,
  loadThreeGppArchiveIndex,
  loadThreeGppLatestFallback,
} from "./protocolFinder/indexes.ts";
import {
  loadZipManifest,
  decorateZipMembers,
} from "./protocolFinder/members.ts";
export { compareVersionsDesc } from "./protocolFinder/common.ts";
export { parseThreeGppArchiveHtml } from "./protocolFinder/indexes.ts";

function mergeEntries(
  etsiEntries: ReleaseEntry[] = [],
  archiveEntries: ReleaseEntry[] = []
) {
  const byVersion = new Map<string, ReleaseEntry>();
  for (const e of etsiEntries || []) {
    byVersion.set(e.version, { ...e, source: "etsi" });
  }
  for (const a of archiveEntries || []) {
    const existing = byVersion.get(a.version);
    if (existing) {
      existing.zipUrl = a.zipUrl;
      existing.mirrored = a.mirrored;
      existing.zipName = a.zipName;
      if (a.zipSize) existing.zipSize = a.zipSize;
    } else {
      byVersion.set(a.version, { ...a, source: "3gpp" });
    }
  }
  return [...byVersion.values()].sort((a, b) =>
    compareVersionsDesc(a.version, b.version)
  );
}

async function resolveSpecIndexes({ q, v, rel, refresh, signal }: SpecRequest) {
  const spec = parseQuery(q, v);
  const cache = await createCacheHelpers();
  const kiMap = await loadOfficialKiMap();
  const [etsi, archiveRaw, subSpecs] = await Promise.all([
    loadEtsiIndex(spec, refresh, cache, signal),
    loadThreeGppArchiveIndex(spec, refresh, cache, signal, v, rel),
    v === undefined
      ? loadSeriesSubSpecs(spec, refresh, cache, kiMap, signal)
      : [],
  ]);

  let archive = archiveRaw;
  const targetVersion = v || spec.requested;
  const targetRelease = String(rel || "").replace(/^rel-?/i, "");
  const indexed = [...(etsi.entries || []), ...(archive.entries || [])];
  if (
    !indexed.length ||
    (targetVersion && !indexed.some((e) => e.version === targetVersion)) ||
    (targetRelease &&
      !indexed.some((e) => e.version.split(".")[0] === targetRelease))
  ) {
    const versionCode =
      targetVersion &&
      targetVersion
        .split(".")
        .map((n) => Number(n).toString(36))
        .join("");
    const target = versionCode
      ? { ...spec, parsedSpec: { ...spec.parsedSpec, ver: "-" + versionCode } }
      : spec;
    const fallback = await loadThreeGppLatestFallback(
      target,
      rel || targetVersion?.split(".")[0],
      signal
    );
    if (fallback.found)
      archive = {
        ...fallback,
        entries: [...(archive.entries || []), ...(fallback.entries ?? [])],
      };
  }

  if (!etsi.found && !archive.found) {
    if (subSpecs.length > 0 && v === undefined) {
      return {
        spec,
        cache,
        type: guessSpecType(spec),
        id: spec.id,
        title: titles[spec.id],
        dir: undefined,
        archiveDir: `https://www.3gpp.org/ftp/Specs/archive/${spec.series}_series/`,
        sources: { etsi: false, threeGpp: true },
        entries: [],
        subSpecs,
        checked: new Date().toISOString(),
        requested: spec.requested,
        warning: "",
      };
    }
    if (etsi.error && !isHttpMissing(etsi.error)) throw etsi.error;
    if (archive.error && !isHttpMissing(archive.error)) throw archive.error;
    throw invalid("ETSI 和 3GPP 官方归档中均未找到该规范。", 404);
  }

  const entries = mergeEntries(
    etsi.found ? etsi.entries : [],
    archive.found ? archive.entries : []
  );
  const canonicalId = archive.found
    ? (archive.archiveId ?? spec.id)
    : etsi.found
      ? spec.etsiId
      : spec.id;
  const type = etsi.found ? etsi.type : guessSpecType(spec);
  const checked =
    [etsi.checked, archive.checked].filter(Boolean).sort().pop() ||
    new Date().toISOString();
  const warnings = [etsi.warning, archive.warning].filter(Boolean);
  const study = kiMap.get(canonicalId);

  let requested = spec.requested;
  if (!requested && rel !== undefined && String(rel).trim()) {
    const cleanRel = String(rel)
      .trim()
      .replace(/^rel-?/i, "");
    const relNum = Number(cleanRel);
    if (Number.isInteger(relNum) && relNum >= 0 && relNum <= 30) {
      const hit = entries.find((e) => {
        const major = Number(String(e.version || "").split(".")[0]);
        return relNum <= 2 ? major <= 2 : major === relNum;
      });
      if (hit) requested = hit.version;
      else
        warnings.push(
          `该规范暂无 Release ${relNum} 版本，已显示最新可用版本。`
        );
    }
  }

  return {
    spec,
    cache,
    type,
    id: canonicalId,
    title: titles[canonicalId] || titles[spec.etsiId] || study?.project,
    dir: etsi.found ? etsi.dir : undefined,
    archiveDir: archive.found ? archive.archiveDir : undefined,
    sources: { etsi: etsi.found, threeGpp: archive.found },
    entries,
    subSpecs,
    checked,
    requested,
    warning: warnings.join(" "),
  };
}

export async function resolveProtocol({
  q,
  v,
  rel,
  refresh,
  signal,
}: SpecRequest) {
  const ctx = await resolveSpecIndexes({ q, v, rel, refresh, signal });

  if (v !== undefined) {
    const entry = ctx.entries.find((e) => e.version === v);
    if (!entry) throw invalid("目录中没有这个版本。", 404);

    if (entry.source === "etsi" && ctx.dir) {
      const name = ctx.type + ctx.spec.key + "-" + entry.folder + ".json";
      let pdf = await ctx.cache.read<string>(name);
      if (!pdf) {
        const page = await directory(ctx.dir + entry.folder + "/", signal);
        const filename = page.match(/href="[^"]*\/([a-z0-9_-]+\.pdf)"/i)?.[1];
        if (!filename) throw invalid("此版本目录中没有 PDF。", 404);
        pdf = ctx.dir + entry.folder + "/" + filename;
        await ctx.cache.save(name, pdf);
      }
      return {
        source: "etsi",
        pdf,
        zipUrl: entry.zipUrl,
      };
    }

    const manifest = await loadZipManifest(ctx.id, entry, refresh, ctx.cache);
    const members = await decorateZipMembers(ctx.id, manifest);
    const { wordMaxBytes } = pdfTools.getConfig();
    return {
      source: "3gpp",
      zipUrl: entry.zipUrl,
      zipName: entry.zipName,
      zipSize: entry.zipSize,
      totalSize: manifest.totalSize,
      wordMaxBytes,
      members,
    };
  }

  return {
    type: ctx.type,
    id: ctx.id,
    title: ctx.title,
    dir: ctx.dir,
    archiveDir: ctx.archiveDir,
    sources: ctx.sources,
    subSpecs: ctx.subSpecs?.length ? ctx.subSpecs : undefined,
    index: { entries: ctx.entries, checked: ctx.checked },
    requested: ctx.requested,
    warning: ctx.warning,
  };
}

async function resolveMemberTarget({ q, v, member }: MemberRequest) {
  if (typeof member !== "string" || !member.trim() || member.length > 260)
    throw invalid("请指定要转换的文档名称。", 400);
  const ctx = await resolveSpecIndexes({ q, v, refresh: "0" });
  const entry = ctx.entries.find((e) => e.version === v);
  if (!entry) throw invalid("目录中没有这个版本。", 404);
  if (entry.source !== "3gpp" || !entry.zipUrl)
    throw invalid("该版本已有 ETSI 官方 PDF，无需转换。", 400);

  const manifest = await loadZipManifest(ctx.id, entry, "0", ctx.cache);
  const target = (manifest.entries || []).find((m) => m.name === member);
  if (!target) throw invalid("压缩包中没有这个子文档。", 404);

  return {
    archiveId: ctx.id,
    zipName: manifest.zipName,
    zipUrl: manifest.zipUrl,
    allowAnyFtp: !!entry.mirrored,
    entry: target,
  };
}

export async function convertProtocolMember({ q, v, member }: MemberRequest) {
  const target = await resolveMemberTarget({ q, v, member });
  return pdfTools.startConversion(target);
}

export async function getProtocolMemberStatus({ q, v, member }: MemberRequest) {
  const target = await resolveMemberTarget({ q, v, member });
  const hash = pdfTools.pdfCacheKey(
    target.archiveId,
    target.zipName,
    target.entry.name
  );
  const filename = pdfTools.displayPdfFilename(target.entry.name);
  return pdfTools.getJobView(hash, filename);
}
