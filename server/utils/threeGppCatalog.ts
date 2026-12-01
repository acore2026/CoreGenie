import { load } from "cheerio";
import { errorMessage } from "./errors/message.ts";
type Snapshot<T> = T & { fetchedAt: string; stale: boolean; warning?: string };
interface Link {
  name: string;
  url: string;
  text: string;
}
interface Heading {
  value: string;
  label: string;
  source: string;
  title: string;
}
interface KiReference {
  value: string;
  label: string;
  source: string;
  agendaItem: string;
  isKeyIssue: boolean;
  referenceTdoc: string;
  referenceTitle: string;
}
export interface AgendaDocument {
  document: string;
  title: string;
  agenda: string;
  source: string;
  status: string;
  type: string;
  purpose: string;
  release: string;
  workItem: string;
  comments: string;
  referenceUrl: string;
}

const GROUPS = [
  "SA",
  "SA1",
  "SA2",
  "SA3",
  "SA4",
  "SA5",
  "SA6",
  "RAN",
  "RAN1",
  "RAN2",
  "RAN3",
  "RAN4",
  "RAN5",
  "CT",
  "CT1",
  "CT3",
  "CT4",
  "CT6",
];
const ORIGIN = "https://www.3gpp.org";
const TTL = 60 * 60 * 1000;
const MAX_BYTES = 8 * 1024 * 1024;
const cache = new Map<
  string,
  { value?: Snapshot<object>; expires: number; error?: string }
>();
const pending = new Map<string, Promise<Snapshot<object>>>();
const clean = (value: unknown) =>
  String(value || "")
    .replace(/\s+/g, " ")
    .trim();

function officialUrl(
  value: string | URL,
  base: string | URL = `${ORIGIN}/ftp/`
) {
  const url = new URL(value, base);
  if (
    url.origin !== ORIGIN ||
    !url.pathname.startsWith("/ftp/") ||
    url.username ||
    url.password
  )
    throw new Error("只允许读取 3GPP 官方资料目录。");
  url.hash = "";
  return url;
}

async function readOfficialBuffer(
  value: string | URL,
  redirects = 0,
  signal = AbortSignal.timeout(60000)
): Promise<Buffer> {
  const url = officialUrl(value);
  const response = await fetch(url, {
    redirect: "manual",
    signal,
    headers: {
      "User-Agent": "Mozilla/5.0 AnythingLLM-Agent/1.0",
      Accept: "text/html,application/octet-stream;q=0.9,*/*;q=0.8",
      "Cache-Control": "no-cache",
    },
  });
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    await response.body?.cancel();
    const location = response.headers.get("location");
    if (redirects >= 3 || !location)
      throw new Error("官方资料地址重定向过多。");
    return readOfficialBuffer(
      officialUrl(location, url).href,
      redirects + 1,
      signal
    );
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`3GPP 官方网站返回 HTTP ${response.status}。`);
  }
  if (Number(response.headers.get("content-length")) > MAX_BYTES) {
    await response.body?.cancel();
    throw new Error("官方目录或清单超过读取大小限制。");
  }
  let size = 0;
  const chunks = [];
  if (!response.body) throw new Error("官方资料缺少响应内容。");
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error("官方目录或清单超过读取大小限制。");
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function readOfficial(
  value: string | URL,
  redirects = 0,
  signal?: AbortSignal
) {
  const buffer = await readOfficialBuffer(value, redirects, signal);
  const charset = buffer
    .subarray(0, 4096)
    .toString("ascii")
    .match(/charset\s*=\s*["']?([\w-]+)/i)?.[1];
  const html = new TextDecoder(
    /^(?:windows-1252|iso-8859-1)$/i.test(charset || "")
      ? "windows-1252"
      : "utf-8"
  ).decode(buffer);
  if (
    !/<(?:html|table|a|p|div)\b/i.test(html) ||
    /<title>[^<]*(?:access denied|authentication|blocked|sign in)/i.test(html)
  )
    throw new Error("官方资料暂时无法读取，请稍后重试或手动填写。");
  return html;
}

async function cached<T extends object>(
  key: string,
  loader: () => Promise<T>
): Promise<Snapshot<T>> {
  const prior = cache.get(key);
  if (prior && prior.expires > Date.now()) {
    if (prior.error) throw new Error(prior.error);
    if (prior.value) return prior.value as Snapshot<T>;
  }
  const inflight = pending.get(key);
  if (inflight) return inflight as Promise<Snapshot<T>>;
  if (pending.size >= 12) throw new Error("正在读取其他会议资料，请稍后重试。");
  const promise = (async () => {
    try {
      const value = {
        ...(await loader()),
        fetchedAt: new Date().toISOString(),
        stale: false,
      };
      cache.set(key, { value, expires: Date.now() + TTL });
      return value;
    } catch (error) {
      if (prior?.value) {
        const value = {
          ...(prior.value as Snapshot<T>),
          stale: true,
          warning: "官方资料暂时无法刷新，当前显示上次读取的内容。",
        };
        cache.set(key, { value, expires: Date.now() + 30000 });
        return value;
      }
      cache.set(key, {
        error: errorMessage(error),
        expires: Date.now() + 30000,
      });
      throw error;
    } finally {
      pending.delete(key);
      while (cache.size > 128) {
        const first = cache.keys().next();
        if (first.done) break;
        cache.delete(first.value);
      }
    }
  })();
  pending.set(key, promise);
  return promise;
}

function links(html: string, base: string) {
  const $ = load(html);
  const result = new Map<string, Link>();
  $("a[href]").each((_, el) => {
    try {
      const url = officialUrl($(el).attr("href") ?? "", base);
      url.search = "";
      const parent = new URL(base).pathname.replace(/\/$/, "") + "/";
      if (!url.pathname.toLowerCase().startsWith(parent.toLowerCase())) return;
      const tail = decodeURIComponent(
        url.pathname.slice(parent.length)
      ).replace(/\/$/, "");
      if (!tail || tail.includes("/")) return;
      result.set(url.href, {
        url: url.href,
        name: tail,
        text: clean($(el).text()),
      });
    } catch {
      /* Ignore navigation and off-site links. */
    }
  });
  return [...result.values()];
}

function parseMeetings(html: string, base: string, group: string) {
  const prefix = group
    .replace(/^SA/, "S")
    .replace(/^RAN/, "R")
    .replace(/^CT/, "C");
  const folderPrefix = group.startsWith("CT")
    ? `(?:TSG${prefix}|TSG${group}|${group})`
    : `TSG${prefix}`;
  const pattern = new RegExp(
    `^${folderPrefix}[_-](\\d+)([a-z]*)(?:[_-]|$)`,
    "i"
  );
  return links(html, base)
    .flatMap((link) => {
      const match = link.name.match(pattern);
      if (!match) return [];
      // Directory modification time is NOT a meeting date.
      const date = link.name.match(
        /[_-](20\d{2})-(0[1-9]|1[0-2])(?:-([0-3]\d))?(?:$|_)/
      );
      const id = link.name;
      const dateText = date
        ? `${date[1]}-${date[2]}${date[3] ? `-${date[3]}` : ""}`
        : null;
      return [
        {
          id,
          number: Number(match[1]),
          suffix: match[2],
          year: date ? Number(date[1]) : null,
          date: dateText,
          label: `${group}#${match[1]}${match[2]} · ${link.name.replace(pattern, "").replace(/_/g, " ")}`,
          source: link.url.replace(/\/$/, "") + "/",
        },
      ];
    })
    .sort((a, b) => a.number - b.number || a.suffix.localeCompare(b.suffix));
}

async function meetings(group: string) {
  if (!GROUPS.includes(group)) throw new Error("请选择有效的工作组。");
  return cached(`meetings:${group}`, async () => {
    const family = group.match(/^(SA|RAN|CT)/)?.[1];
    if (!family) throw new Error("请选择有效的工作组。");
    const base = `${ORIGIN}/ftp/tsg_${family.toLowerCase()}/`;
    const number = group.slice(family.length);
    const pattern = number
      ? new RegExp(`^WG${number}(?:_|$)`, "i")
      : new RegExp(`^TSG_${family}$`, "i");
    const dirs = links(await readOfficial(`${base}?sortby=name`), base).filter(
      (link) => pattern.test(link.name)
    );
    if (dirs.length !== 1)
      throw new Error("未能确定这个工作组的官方资料目录，可先手动填写。");
    const source = dirs[0].url.replace(/\/$/, "") + "/";
    const entries = parseMeetings(
      await readOfficial(`${source}?sortby=name`),
      source,
      group
    );
    if (!entries.length)
      throw new Error("官方目录未返回可识别的会议列表，可先手动填写。");
    return { group, source, meetings: entries };
  });
}

function parseAgenda(html: string, source: string) {
  const $ = load(html);
  $("script, style").remove();
  const entries = new Map<string, Heading>();
  const kiReferences = new Map<string, KiReference>();
  const add = (number: string, title: string) => {
    title = clean(title);
    if (
      !/^\d+(?:\.\d+)*\.?$/.test(number) ||
      !title ||
      title === "-" ||
      title.length > 1200
    )
      return;
    number = number.replace(/\.$/, "");
    if (!entries.has(number))
      entries.set(number, {
        value: number,
        title,
        label: `${number} · ${title}`,
        source,
      });
  };
  $("tr").each((_, row) => {
    const cells = $(row)
      .children("td,th")
      .map((_, el) => clean($(el).text()))
      .get();
    if (!cells.length) return;
    // TdocsByAgenda rows: item, TDoc, type, purpose, TITLE. Never treat a TDoc title as a KI definition.
    if (cells.length >= 6) {
      if (cells[1] === "-" && cells[2] === "-") add(cells[0], cells[4]);
      else if (
        /^[SCR][\w]*-\d+/i.test(cells[1]) &&
        /^\d+(?:\.\d+)*$/.test(cells[0])
      ) {
        for (const match of cells[4].matchAll(
          /\b(?:KI|Key\s+Issue)\s*#?\s*(\d+)\b/gi
        )) {
          const value = `ki:${cells[0]}:${match[1]}`;
          if (!kiReferences.has(value))
            kiReferences.set(value, {
              value,
              agendaItem: cells[0],
              label: `KI#${match[1]} · ${cells[0]}（提案标题标记）`,
              source,
              isKeyIssue: true,
              referenceTdoc: cells[1],
              referenceTitle: cells[4],
            });
        }
      }
      return;
    }
    if (cells.length >= 2) add(cells[0], cells[1]);
  });
  if (!entries.size) {
    $("p,h1,h2,h3,h4,h5,li").each((_, el) => {
      const text = clean($(el).text());
      const match = text.match(/^(\d+(?:\.\d+)*\.?)\s+(.+)$/);
      if (match) add(match[1], match[2]);
    });
  }
  const items = [...entries.values()];
  const headings = items.map((item) => {
    const parents = item.value
      .split(".")
      .slice(0, -1)
      .map((_, i, parts) => entries.get(parts.slice(0, i + 1).join("."))?.title)
      .filter(Boolean);
    return {
      ...item,
      description: parents.join(" / "),
      isKeyIssue: /\b(?:KI\s*#?\s*\d+|Key\s+Issues?\b)/i.test(item.title),
    };
  });
  const suggestions = [...kiReferences.values()].map((item) => ({
    ...item,
    description: `${entries.get(item.agendaItem)?.title || item.agendaItem} / ${item.referenceTdoc}：${item.referenceTitle}（并非 KI 正式定义）`,
  }));
  return [...suggestions, ...headings];
}

// Unlike the compact KI picker, downloads need every TDoc, not one example
// title per KI/agenda pair. Keep official metadata and revisions intact.
function parseAgendaDocuments(html: string, source: string) {
  const $ = load(html);
  const documents = new Map<string, AgendaDocument>();
  $("tr").each((_, row) => {
    const cells = $(row)
      .children("td,th")
      .map((_, el) => clean($(el).text()))
      .get();
    if (
      cells.length < 10 ||
      !/^\d+(?:\.\d+)*$/.test(cells[0]) ||
      !/^[SC]\d-\d{6,8}$/i.test(cells[1])
    )
      return;
    const document = cells[1].toUpperCase();
    documents.set(`${cells[0]}:${document}`, {
      document,
      agenda: cells[0],
      type: cells[2],
      purpose: cells[3],
      title: cells[4],
      source: cells[5],
      release: cells[6],
      workItem: cells[7],
      comments: cells[8],
      status: cells[9],
      referenceUrl: source,
    });
  });
  return [...documents.values()];
}

export type CatalogMeeting = ReturnType<typeof parseMeetings>[number];
interface AgendaSnapshot {
  group: string;
  meetingId: string;
  source: string;
  items: ReturnType<typeof parseAgenda>;
  documents?: AgendaDocument[];
  warning?: string;
}

async function agenda(
  group: string,
  meetingId: string,
  {
    meeting: snapshotMeeting,
    includeDocuments = false,
    fresh = false,
    signal,
  }: {
    meeting?: CatalogMeeting;
    includeDocuments?: boolean;
    fresh?: boolean;
    signal?: AbortSignal;
  } = {}
): Promise<Snapshot<AgendaSnapshot>> {
  const meeting =
    snapshotMeeting ||
    (await meetings(group)).meetings.find((item) => item.id === meetingId);
  if (!meeting) throw new Error("该会议不在官方列表中，请重新选择。");
  const loader = async () => {
    let candidates = links(
      await readOfficial(`${meeting.source}?sortby=name`, 0, signal),
      meeting.source
    );
    let htmlLinks = candidates.filter((link) =>
      /(?:agenda|tdocsbyagenda).*\.html?$/i.test(link.name)
    );
    if (!htmlLinks.length) {
      const folder = candidates.find((link) => /^agenda$/i.test(link.name));
      if (folder) {
        const base = folder.url.replace(/\/$/, "") + "/";
        candidates = links(
          await readOfficial(`${base}?sortby=name`, 0, signal),
          base
        );
        htmlLinks = candidates.filter((link) => /\.html?$/i.test(link.name));
      }
    }
    htmlLinks.sort(
      (a, b) =>
        Number(/tdocsbyagenda/i.test(b.name)) -
          Number(/tdocsbyagenda/i.test(a.name)) ||
        b.name.localeCompare(a.name, "en", { numeric: true })
    );
    for (const link of htmlLinks.slice(0, 3)) {
      const html = await readOfficial(link.url, 0, signal);
      const items = parseAgenda(html, link.url);
      if (items.length)
        return {
          group,
          meetingId,
          source: link.url,
          items: items.slice(0, 1000),
          documents: parseAgendaDocuments(html, link.url),
        };
    }
    return {
      group,
      meetingId,
      source: meeting.source,
      items: [],
      warning:
        "暂未找到可解析的 HTML 议程。议程可能尚未发布，或仅提供 Word/PDF；可以手动填写 KI 或议程项。",
    };
  };
  const result = fresh
    ? { ...(await loader()), fetchedAt: new Date().toISOString(), stale: false }
    : await cached(`agenda:${group}:${meetingId}`, loader);
  if (includeDocuments) return result;
  const { documents: _documents, ...picker } = result;
  return picker;
}

export {
  GROUPS,
  meetings,
  agenda,
  parseMeetings,
  parseAgenda,
  parseAgendaDocuments,
  officialUrl,
  readOfficial,
  readOfficialBuffer,
  links,
  cache,
};
