import path from "node:path";
import { invalid } from "../threeGppClassifier.ts";
import {
  isAbortError,
  curlHeadOk,
  getActiveSources,
  listFromSource,
  checkFileInSource,
} from "../threeGppSources.ts";
import {
  type Lookup,
  missingDocument,
  MAX_DEFAULT_CONFERENCES,
  throwIfAborted,
  sortMeetingEntries,
  filterConferencesByHint,
} from "./common.ts";
import { inspectIfAvailable } from "./files.ts";

export async function resolveTdoc({
  classification,
  hint = "",
  refresh = false,
  signal,
  onProgress,
  inspect = true,
}: Lookup<"tdoc">) {
  const docId = classification.normalizedId;
  const { wgKey, wgPath, docPrefix } = classification;
  if (!wgKey || !wgPath) throw invalid("未找到该文档所属工作组。");
  const sources = getActiveSources();
  const searchedFolders = [];
  let accessedDirectory = false;

  for (const source of sources) {
    throwIfAborted(signal);

    // 1. Check mirror sync inbox first (when local/HTTP mirror is configured)
    if (source.id !== "public" && !hint) {
      const syncRel = `Meetings_3GPP_SYNC/${wgKey}/INBOX/${docId}.zip`;
      const syncHit = await checkFileInSource(source, syncRel, { signal });
      if (syncHit) {
        const zipInfo = await inspectIfAvailable(syncHit, signal, inspect);
        return {
          kind: "tdoc",
          id: docId,
          wgKey,
          wgPath,
          meetingFolder: `Meetings_3GPP_SYNC/${wgKey}`,
          meetingNumber: null,
          subfolder: "INBOX",
          sourceId: source.id,
          sourceLabel: source.label,
          relPath: syncHit.relPath,
          zipName: `${docId}.zip`,
          zipUrl: syncHit.url,
          dirUrl:
            source.id === "local-mirror"
              ? null
              : new URL(".", syncHit.url).href,
          ...zipInfo,
          searchedCount: 1,
        };
      }
    }

    // 2. List WG conferences and search newest first (or matching meeting hint)
    let rawEntries;
    try {
      rawEntries = await listFromSource(source, wgPath, { signal, refresh });
    } catch (err) {
      if (isAbortError(err)) throw err;
      continue;
    }

    accessedDirectory = true;
    const conferences = sortMeetingEntries(rawEntries, docPrefix);
    const candidates = filterConferencesByHint(conferences, hint);

    // Probe conferences in small batches (concurrency 4) preserving newest-first priority
    const BATCH_SIZE = 4;
    for (let i = 0; i < candidates.length; i += BATCH_SIZE) {
      throwIfAborted(signal);
      const slice = candidates.slice(i, i + BATCH_SIZE);
      onProgress?.({
        group: wgKey,
        source: source.label,
        meeting: slice[0].name,
        checked: i,
        total: candidates.length,
      });
      const checks = await Promise.all(
        slice.map(async (conf) => {
          searchedFolders.push(conf.name);
          for (const subfolder of ["Docs", "INBOX"]) {
            const relPath = `${wgPath}/${conf.name}/${subfolder}/${docId}.zip`;
            const hit = await checkFileInSource(source, relPath, { signal });
            if (hit) {
              return { conf, subfolder, hit };
            }
          }
          // When user explicitly gave a meeting hint, also check directory listing for case/extension differences
          if (String(hint || "").trim()) {
            for (const subfolder of ["Docs", "INBOX"]) {
              try {
                const subEntries = await listFromSource(
                  source,
                  `${wgPath}/${conf.name}/${subfolder}`,
                  { signal }
                );
                const lowerTarget = docId.toLowerCase();
                const match = subEntries.find(
                  (e) =>
                    !e.isDir &&
                    (e.name.toLowerCase() === `${lowerTarget}.zip` ||
                      e.name.toLowerCase().startsWith(`${lowerTarget}.`))
                );
                if (match) {
                  return {
                    conf,
                    subfolder,
                    hit: {
                      sourceId: source.id,
                      sourceLabel: source.label,
                      relPath: match.relPath,
                      localPath: match.localPath,
                      url: match.url,
                      size: undefined,
                    },
                  };
                }
              } catch (err) {
                if (isAbortError(err)) throw err;
              }
            }
          }
          return null;
        })
      );

      const matched = checks.find(Boolean);
      if (matched) {
        const { conf, subfolder, hit } = matched;
        const zipName = path.posix.basename(hit.relPath);
        const zipInfo = await inspectIfAvailable(hit, signal, inspect);
        return {
          kind: "tdoc",
          id: docId,
          wgKey,
          wgPath,
          meetingFolder: conf.name,
          meetingNumber: conf.number,
          subfolder,
          sourceId: source.id,
          sourceLabel: source.label,
          relPath: hit.relPath,
          zipName,
          zipUrl: hit.url,
          dirUrl:
            source.id === "local-mirror" ? null : new URL(".", hit.url).href,
          ...zipInfo,
          searchedCount: searchedFolders.length,
        };
      }
    }
  }

  if (!accessedDirectory)
    throw invalid("无法读取工作组目录，请检查网络或镜像配置后重试。", 502);
  const hintText = String(hint || "").trim()
    ? `会议 ${String(hint).trim()} 中`
    : `最近 ${MAX_DEFAULT_CONFERENCES} 次会议中`;
  throw invalid(
    `在 ${wgKey} 的${hintText}未找到 ${docId}。可以填具体会议号，或输入 all 扩大到全部历史会议。`,
    404
  );
}

export async function resolveWorkshop({
  classification,
  refresh = false,
  signal,
}: Lookup<"workshop">) {
  const docId = classification.normalizedId;
  const lowerDoc = docId.toLowerCase();
  const sources = getActiveSources();
  const candidateRoots = ["tsg_sa/TSG_SA/Workshops", "workshop"];

  for (const source of sources) {
    for (const root of candidateRoots) {
      if (root === "workshop" && source.id === "public") continue;
      throwIfAborted(signal);
      let entries;
      try {
        entries = await listFromSource(source, root, { signal, refresh });
      } catch (err) {
        if (isAbortError(err)) throw err;
        continue;
      }

      // Direct file match in workshop root
      const directFile = entries.find(
        (e) => !e.isDir && e.name.toLowerCase().split(".")[0] === lowerDoc
      );
      if (directFile) {
        const zipInfo = await inspectIfAvailable(directFile, signal);
        return {
          kind: "workshop",
          id: docId,
          wgKey: "Workshop",
          wgPath: root,
          meetingFolder: root,
          subfolder: "",
          sourceId: source.id,
          sourceLabel: source.label,
          relPath: directFile.relPath,
          zipName: directFile.name,
          zipUrl: directFile.url,
          dirUrl:
            source.id === "local-mirror"
              ? null
              : new URL(".", directFile.url).href,
          ...zipInfo,
        };
      }

      // Workshop IDs start with the two-digit year. Prefer matching dated folders.
      const year = docId.match(/^SWS-(\d{2})/)?.[1];
      const subDirs = entries
        .filter((e) => e.isDir)
        .sort(
          (a, b) =>
            Number(!!year && b.name.startsWith("20" + year)) -
              Number(!!year && a.name.startsWith("20" + year)) ||
            b.name.localeCompare(a.name, "en", { numeric: true })
        );
      for (const dir of subDirs) {
        throwIfAborted(signal);
        for (const sub of ["Docs", "INBOX", ""]) {
          const relPath = sub
            ? `${dir.relPath}/${sub}/${docId}.zip`
            : `${dir.relPath}/${docId}.zip`;
          const hit = await checkFileInSource(source, relPath, { signal });
          if (hit) {
            const zipInfo = await inspectIfAvailable(hit, signal);
            return {
              kind: "workshop",
              id: docId,
              wgKey: "Workshop",
              wgPath: root,
              meetingFolder: dir.name,
              subfolder: sub,
              sourceId: source.id,
              sourceLabel: source.label,
              relPath: hit.relPath,
              zipName: `${docId}.zip`,
              zipUrl: hit.url,
              dirUrl:
                source.id === "local-mirror"
                  ? null
                  : new URL(".", hit.url).href,
              ...zipInfo,
            };
          }
        }
      }
    }
  }

  throw invalid(`在 3GPP Workshops 目录中未找到 ${docId}。`, 404);
}

export async function resolveRfc({ classification, signal }: Lookup<"rfc">) {
  const num = classification.rfcNumber;
  const id = `rfc${num}`;
  const sources = getActiveSources();

  // Check local mirror first if configured
  const localMirror = sources.find((s) => s.id === "local-mirror");
  if (localMirror) {
    const localHit = await checkFileInSource(
      localMirror,
      `IETF-mirror/rfc/${id}.txt`,
      { signal }
    );
    if (localHit) {
      return {
        kind: "rfc",
        id: id.toUpperCase(),
        number: num,
        sourceLabel: "本地镜像",
        txtUrl: `https://www.rfc-editor.org/rfc/${id}.txt`,
        htmlUrl: `https://www.rfc-editor.org/rfc/${id}.html`,
        pdfUrl: `https://www.rfc-editor.org/rfc/pdfrfc/${id}.txt.pdf`,
        datatrackerUrl: `https://datatracker.ietf.org/doc/${id}/`,
        localUrl: localHit.url,
      };
    }
  }

  const txtUrl = `https://www.rfc-editor.org/rfc/${id}.txt`;
  const check = await curlHeadOk(txtUrl, { signal, timeoutSec: 10 });
  if (!check.ok) {
    if (!missingDocument(check.error))
      throw invalid("暂时无法连接官方文档网站，请稍后重试。", 502);
    throw invalid(`未在 RFC Editor 找到 RFC ${num}，请核对编号。`, 404);
  }

  return {
    kind: "rfc",
    id: id.toUpperCase(),
    number: num,
    sourceLabel: "RFC Editor 官方",
    txtUrl,
    htmlUrl: `https://www.rfc-editor.org/rfc/${id}.html`,
    pdfUrl: `https://www.rfc-editor.org/rfc/pdfrfc/${id}.txt.pdf`,
    datatrackerUrl: `https://datatracker.ietf.org/doc/${id}/`,
  };
}

export async function resolveIetfDraft({
  classification,
  signal,
}: Lookup<"ietf-draft">) {
  const id = classification.normalizedId;
  const txtUrl = `https://www.ietf.org/archive/id/${id}.txt`;
  const check = await curlHeadOk(txtUrl, { signal, timeoutSec: 10 });
  if (!check.ok) {
    if (!missingDocument(check.error))
      throw invalid("暂时无法连接官方文档网站，请稍后重试。", 502);
    throw invalid(
      `未在 IETF Archive 找到 ${id}.txt（如省略了版本号，可尝试补上 -00、-01 等后缀）。`,
      404
    );
  }
  return {
    kind: "ietf-draft",
    id,
    sourceLabel: "IETF Archive 官方",
    txtUrl,
    datatrackerUrl: `https://datatracker.ietf.org/doc/${id.replace(/-\d{2}$/, "")}/`,
  };
}
