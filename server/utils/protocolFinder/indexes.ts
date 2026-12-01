import path from "node:path";
import { load } from "cheerio";
import { matchSpecFilename, RELEASE_LADDER } from "../threeGppClassifier.ts";
import {
  PUBLIC_FTP_BASE,
  getActiveSources,
  listFromSource,
} from "../threeGppSources.ts";
import {
  compareVersionsDesc,
  directory,
  isHttpMissing,
  guessSpecType,
  titles,
  type Spec,
  type Study,
  type Cache,
  type StoredIndex,
  type ArchiveIndex,
  type ReleaseEntry,
} from "./common.ts";

function formatArchiveSize(rawText?: string) {
  const clean = String(rawText || "").trim();
  const kbMatch = clean.match(/^([\d.,]+)\s*KB$/i);
  if (!kbMatch) return clean || undefined;
  const kb = Number(kbMatch[1].replace(",", "."));
  if (!Number.isFinite(kb) || kb <= 0) return clean;
  if (kb >= 1024) return `${(kb / 1024).toFixed(1)} MB`;
  return `${Math.round(kb)} KB`;
}

export function parseThreeGppArchiveHtml(
  html: string,
  baseUrl: string,
  spec: Pick<Spec, "rawPart" | "partNumeric" | "series" | "item">
) {
  const $ = load(html);
  const partPattern = spec.rawPart
    ? spec.rawPart.includes("-")
      ? `-${spec.rawPart.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`
      : `-0?${spec.partNumeric}`
    : "";
  const pattern = new RegExp(
    `^${spec.series}${spec.item}${partPattern}-([0-9a-z]{3})\\.zip$`,
    "i"
  );
  const byVersion = new Map<
    string,
    ReleaseEntry & { zipName: string; zipUrl: string }
  >();

  $("tr").each((_, row) => {
    const link = $(row).find("a.file[href], a[href]").first();
    const href = link.attr("href");
    if (!href) return;
    let url;
    try {
      url = new URL(href, baseUrl);
    } catch {
      return;
    }
    if (
      url.origin !== "https://www.3gpp.org" ||
      !url.pathname.startsWith("/ftp/Specs/archive/")
    )
      return;
    const filename = path.posix.basename(decodeURIComponent(url.pathname));
    const match = filename.match(pattern);
    if (!match) return;

    const version = [...match[1].toLowerCase()]
      .map((c) => parseInt(c, 36))
      .join(".");
    const cells = $(row)
      .children("td")
      .map((__, td) => $(td).text().replace(/\s+/g, " ").trim())
      .get();
    const dateCell = cells.find((c) => /^\d{4}\/\d{2}\/\d{2}/.test(c));
    const sizeCell = cells.find((c) => /[\d.,]+\s*(?:KB|MB|B)$/i.test(c));
    byVersion.set(version, {
      version,
      date: dateCell ? dateCell.split(" ")[0] : undefined,
      source: "3gpp",
      zipName: filename,
      zipUrl: url.href,
      zipSize: formatArchiveSize(sizeCell),
    });
  });

  // Fallback for lightweight HTML fixtures without <table> markup.
  if (!byVersion.size) {
    $("a[href]").each((_, el) => {
      const href = $(el).attr("href");
      if (!href) return;
      let url;
      try {
        url = new URL(href, baseUrl);
      } catch {
        return;
      }
      if (
        url.origin !== "https://www.3gpp.org" ||
        !url.pathname.startsWith("/ftp/Specs/archive/")
      )
        return;
      const filename = path.posix.basename(decodeURIComponent(url.pathname));
      const match = filename.match(pattern);
      if (!match) return;
      const version = [...match[1].toLowerCase()]
        .map((c) => parseInt(c, 36))
        .join(".");
      byVersion.set(version, {
        version,
        source: "3gpp",
        zipName: filename,
        zipUrl: url.href,
      });
    });
  }

  return [...byVersion.values()].sort((a, b) =>
    compareVersionsDesc(a.version, b.version)
  );
}

const SERIES_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export async function loadSeriesSubSpecs(
  spec: Spec,
  refresh: string | undefined,
  cache: Cache,
  kiMap: Map<string, Study>,
  signal?: AbortSignal
) {
  if (spec.rawPart) return [];
  const seriesDir = `https://www.3gpp.org/ftp/Specs/archive/${spec.series}_series/`;
  const file = `3gpp-series-${spec.series}.json`;
  let seriesIndex = await cache.read<{ dirs: string[]; checked: string }>(file);

  const isStale =
    !seriesIndex ||
    refresh === "1" ||
    !seriesIndex.checked ||
    Date.now() - Date.parse(seriesIndex.checked) > SERIES_CACHE_TTL_MS;

  if (isStale) {
    try {
      const html = await directory(seriesDir, signal);
      const $ = load(html);
      const dirs = new Set<string>();
      $("a[href]").each((_, el) => {
        const href = $(el).attr("href");
        if (!href) return;
        let url;
        try {
          url = new URL(href, seriesDir);
        } catch {
          return;
        }
        if (
          url.origin !== "https://www.3gpp.org" ||
          !url.pathname.startsWith(`/ftp/Specs/archive/${spec.series}_series/`)
        )
          return;
        const name = path.posix.basename(
          decodeURIComponent(url.pathname).replace(/\/$/, "")
        );
        if (/^\d{2}\.\d{3}-\d{1,2}$/.test(name)) dirs.add(name);
      });
      seriesIndex = {
        dirs: [...dirs].sort((a, b) =>
          a.localeCompare(b, "en", { numeric: true })
        ),
        checked: new Date().toISOString(),
      };
      await cache.save(file, seriesIndex);
    } catch {
      signal?.throwIfAborted();
      if (!seriesIndex) {
        await cache.save(file, {
          dirs: [],
          checked: new Date().toISOString(),
        });
        return [];
      }
    }
  }

  const prefix = `${spec.series}.${spec.item}-`;
  const matched = (seriesIndex?.dirs || []).filter((d) => d.startsWith(prefix));
  const defaultType = guessSpecType(spec);
  return matched.map((id) => {
    const study = kiMap.get(id);
    return {
      id,
      type: defaultType,
      group: study?.group || undefined,
      title: titles[id] || study?.project || undefined,
      kiCount: study?.byNumber?.size || undefined,
    };
  });
}

export async function loadEtsiIndex(
  spec: Spec,
  refresh: string | undefined,
  cache: Cache,
  signal?: AbortSignal
) {
  if (spec.rawPart.includes("-")) return { found: false };
  const types = spec.kind
    ? [spec.kind]
    : Number(spec.item) >= 700
      ? ["TR", "TS"]
      : ["TS", "TR"];

  let lastError = null;

  for (const type of types) {
    const dir =
      "https://www.etsi.org/deliver/etsi_" +
      type.toLowerCase() +
      "/" +
      spec.base +
      "_" +
      (spec.base + 99) +
      "/" +
      spec.key +
      "/";
    const file = type + spec.key + ".json";
    let index = await cache.read<StoredIndex>(file);
    let warning = "";

    if (index?.missing && refresh !== "1") continue;

    if (!index || index.missing || refresh === "1") {
      try {
        const entries = [];
        for (const row of (await directory(dir, signal)).split(
          /<br\s*\/?\s*>/i
        )) {
          const folder = row.match(/>(\d+\.\d+\.\d+_\d+)\s*<\/a>/i)?.[1];
          if (folder) {
            entries.push({
              folder,
              version: folder.split("_")[0].split(".").map(Number).join("."),
              date: row.match(/\d+\/\d+\/\d{4}/)?.[0],
              source: "etsi",
            });
          }
        }
        if (!entries.length) {
          // Directory exists but returned no ETSI version folders.
          continue;
        }
        entries.sort((a, b) => compareVersionsDesc(a.version, b.version));
        index = { entries, checked: new Date().toISOString() };
        await cache.save(file, index);
      } catch (error) {
        signal?.throwIfAborted();
        if (!index && isHttpMissing(error)) {
          await cache.save(file, {
            entries: [],
            missing: true,
            checked: new Date().toISOString(),
          });
          continue;
        }
        if (!index || index.missing) {
          lastError = error;
          continue;
        }
        warning = "刷新失败，当前显示已保存的目录。";
      }
    }

    if (index?.entries?.length) {
      return {
        found: true,
        type,
        dir,
        entries: index.entries.map((e) => ({ ...e, source: "etsi" })),
        checked: index.checked,
        warning,
      };
    }
  }

  return { found: false, error: lastError };
}

export async function loadThreeGppArchiveIndex(
  spec: Spec,
  refresh: string | undefined,
  cache: Cache,
  signal: AbortSignal | undefined,
  version: string | undefined,
  release?: string | number
): Promise<ArchiveIndex> {
  let lastError = null;

  for (const archiveId of spec.archiveIds) {
    const archiveDir = `https://www.3gpp.org/ftp/Specs/archive/${spec.series}_series/${archiveId}/`;
    for (const source of getActiveSources().filter((s) => s.id !== "public")) {
      const rel = `Specs/archive/${spec.series}_series/${archiveId}`;
      try {
        const files = await listFromSource(source, rel, {
          refresh: refresh === "1",
          signal,
        });
        const entries = files.flatMap((item) => {
          const match = item.name.match(/^(.*)-([a-z0-9]{3})\.zip$/i);
          if (!match || match[1] !== archiveId.replace(".", "") || item.isDir)
            return [];
          return [
            {
              source: "3gpp",
              mirrored: true,
              version: [...match[2]].map((c) => parseInt(c, 36)).join("."),
              zipName: item.name,
              zipUrl: item.url,
              zipSize: item.size,
              date: item.date,
            },
          ];
        });
        const wanted = version || spec.requested;
        const wantedRelease = String(release || "").replace(/^rel-?/i, "");
        if (
          entries.some((e) =>
            wanted
              ? e.version === wanted
              : !wantedRelease || e.version.split(".")[0] === wantedRelease
          )
        )
          return {
            found: true,
            entries,
            archiveId,
            archiveDir,
            checked: new Date().toISOString(),
          };
      } catch {
        signal?.throwIfAborted();
        /* Continue with the next source. */
      }
    }
    const file = `3gpp-${archiveId}.json`;
    let index = await cache.read<StoredIndex>(file);
    let warning = "";

    if (index?.missing && refresh !== "1") continue;

    if (!index || index.missing || refresh === "1") {
      try {
        const html = await directory(archiveDir, signal);
        const entries = parseThreeGppArchiveHtml(html, archiveDir, spec);
        if (!entries.length) {
          await cache.save(file, {
            entries: [],
            missing: true,
            archiveId,
            archiveDir,
            checked: new Date().toISOString(),
          });
          continue;
        }
        index = {
          entries,
          archiveId,
          archiveDir,
          checked: new Date().toISOString(),
        };
        await cache.save(file, index);
      } catch (error) {
        signal?.throwIfAborted();
        if (!index && isHttpMissing(error)) {
          await cache.save(file, {
            entries: [],
            missing: true,
            archiveId,
            archiveDir,
            checked: new Date().toISOString(),
          });
          continue;
        }
        if (!index || index.missing) {
          lastError = error;
          continue;
        }
        warning = "3GPP 归档目录刷新失败，当前显示已保存的目录。";
      }
    }

    if (index?.entries?.length) {
      return {
        found: true,
        archiveId: index.archiveId || archiveId,
        archiveDir: index.archiveDir || archiveDir,
        entries: index.entries,
        checked: index.checked,
        warning,
      };
    }
  }

  return { found: false, error: lastError };
}

export async function loadThreeGppLatestFallback(
  spec: Spec,
  rel?: string | number,
  signal?: AbortSignal
): Promise<ArchiveIndex> {
  const parsedRel = Number(
    String(rel || "")
      .replace(/^rel-?/i, "")
      .trim()
  );
  const candidates = [];
  if (Number.isInteger(parsedRel) && parsedRel > 0 && parsedRel <= 30) {
    if (parsedRel <= 2)
      candidates.push(`${PUBLIC_FTP_BASE}Specs/latest-drafts/`);
    candidates.push(
      `${PUBLIC_FTP_BASE}Specs/latest/Rel-${parsedRel}/${spec.series}_series/`
    );
  } else {
    candidates.push(`${PUBLIC_FTP_BASE}Specs/latest-drafts/`);
    for (const r of RELEASE_LADDER) {
      candidates.push(
        `${PUBLIC_FTP_BASE}Specs/latest/Rel-${r}/${spec.series}_series/`
      );
    }
  }

  for (const source of getActiveSources()) {
    for (const dirUrl of candidates) {
      try {
        const items = (
          await listFromSource(source, dirUrl.slice(PUBLIC_FTP_BASE.length), {
            signal,
          })
        ).filter((x) => !x.isDir);
        const matchedName = matchSpecFilename(
          items.map((x) => x.name),
          spec.parsedSpec
        );
        if (!matchedName) continue;
        const item = items.find((x) => x.name === matchedName);
        if (!item) continue;
        const verMatch = matchedName.match(/-([0-9a-z]{3})\.(?:zip|rar)$/i);
        const version = verMatch
          ? [...verMatch[1].toLowerCase()].map((c) => parseInt(c, 36)).join(".")
          : "0.0.0";
        return {
          found: true,
          archiveId: spec.id,
          archiveDir: dirUrl,
          entries: [
            {
              version,
              date: item.date,
              source: "3gpp",
              mirrored: source.id !== "public",
              zipName: item.name,
              zipUrl: item.url,
              zipSize: formatArchiveSize(item.size),
            },
          ],
          checked: new Date().toISOString(),
          warning: "",
        };
      } catch {
        signal?.throwIfAborted();
        // Try next directory in ladder
      }
    }
  }
  return { found: false };
}
