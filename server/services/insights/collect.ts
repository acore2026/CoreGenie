import { load } from "cheerio";
import { z } from "zod";
import { readFile } from "node:fs/promises";
import path from "node:path";
import OpenAI from "openai";
import { analysis, type InsightFeed } from "@coregenie/contracts/insights";
import { serverRoot } from "../../utils/paths.mts";
import { beijingDate, boundedBody, mode, readFeed, saveFeed } from "./store.ts";

const resource = (name: string) =>
  readFile(
    path.resolve(
      serverRoot,
      "../agent-config/skills/device-service-insights/references",
      name
    ),
    "utf8"
  );
const source = z.object({
  name: z.string(),
  url: z.url(),
  links: z.string().optional(),
  body: z.string(),
});
type Source = z.infer<typeof source>;
type Candidate = {
  date: string;
  url: string;
  source: string;
  title: string;
  body: string;
};
const hosts = new Set([
  "www.lightreading.com",
  "www.c114.com.cn",
  "newsletter.semianalysis.com",
  "www.cctime.com",
  "www.qbitai.com",
  "www.ithome.com",
]);
async function download(url: string) {
  const target = new URL(url);
  if (target.protocol !== "https:" || !hosts.has(target.host))
    throw new Error("Unknown source");
  const res = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  });
  const bytes = await boundedBody(res, 4_000_000);
  return new TextDecoder(
    /gb(?:2312|k)/i.test(bytes.subarray(0, 800).toString()) ? "gbk" : "utf-8"
  ).decode(bytes);
}
export function candidates(site: Source, raw: string) {
  const $ = load(raw, { xml: !site.links });
  const urls = new Set<string>();
  return $(site.links || "item")
    .toArray()
    .flatMap((node) => {
      const el = $(node);
      const link = site.links ? el.attr("href") : el.find("link").text().trim();
      if (!link || !URL.canParse(link, site.url)) return [];
      const url = new URL(link, site.url);
      if (
        !["http:", "https:"].includes(url.protocol) ||
        url.host !== new URL(site.url).host ||
        url.username ||
        url.password
      )
        return [];
      url.protocol = "https:";
      url.hash = "";
      const title = (site.links ? el.text() : el.find("title").text())
        .trim()
        .slice(0, 160);
      if (title.length < 6 || urls.has(url.href)) return [];
      urls.add(url.href);
      const stamp = Date.parse(el.find("pubDate").text());
      return [
        {
          url: url.href,
          title,
          date: Number.isFinite(stamp) ? beijingDate(new Date(stamp)) : "",
        },
      ];
    });
}
const relevant =
  /6g|5g|mobile|wireless|satellite|edge|inference|glasses|robot|AI |device|smartphone|telecom|phone|agent|终端|通信|直连|眼镜|智能|卫星|上行|无人|车联|手机|机器人|穿戴|推理|低空|通话|网联|算力|端侧|智驾|座舱|具身|耳机|手表/i;
function score(title: string) {
  if (
    /端侧|眼镜|卫星|直连|5G-A|6G|机器人|通话|网联|低空|穿戴|耳机|手表|具身|座舱|agent|smartphone|glasses|satellite|robot|iot|wireless|mobile network|connected car/i.test(
      title
    )
  )
    return 2;
  return Number(relevant.test(title));
}
async function readSource(
  site: Source,
  previous: Set<string>,
  start: string,
  end: string
) {
  const status: InsightFeed["sources"][number] = {
    name: site.name,
    read: 0,
    status: "empty",
  };
  const articles: Candidate[] = [];
  try {
    const links = candidates(site, await download(site.url));
    if (!links.length) throw new Error("Unreadable listing");
    const batch = links
      .filter(
        (x) =>
          !previous.has(x.url) &&
          (!x.date || (x.date >= start && x.date <= end))
      )
      .sort((a, b) => score(b.title) - score(a.title))
      .slice(0, 6);
    for (const entry of batch) {
      try {
        const $ = load(await download(entry.url));
        $("script, style, nav, footer, iframe, form, aside").remove();
        const match = $("body")
          .text()
          .match(
            /(20\d\d)[年/-](\d{1,2})[月/-](\d{1,2})(?:日|\s)\s*\d{1,2}:\d\d/
          );
        const date =
          entry.date ||
          (match
            ? [
                match[1],
                match[2].padStart(2, "0"),
                match[3].padStart(2, "0"),
              ].join("-")
            : "");
        const body = $(site.body)
          .text()
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 2400);
        if (!date || body.length < 160) {
          status.status = "restricted";
          continue;
        }
        if (date < start || date > end || !z.iso.date().safeParse(date).success)
          continue;
        articles.push({ ...entry, source: site.name, date, body });
        if (articles.length === 3) break;
      } catch {
        status.status = "restricted";
      }
    }
    status.read = articles.length;
    if (articles.length && status.status !== "restricted") status.status = "ok";
  } catch {
    status.status = "unavailable";
  }
  return { articles, status };
}
export async function gather(previous: InsightFeed | null, now = new Date()) {
  const sites = z
    .array(source)
    .max(30)
    .parse(JSON.parse(await resource("daily-sources.json")));
  const known = new Set(previous?.articles.map((a) => a.url));
  const start = beijingDate(new Date(now.getTime() - 6 * 86400000));
  const results = await Promise.all(
    sites.map((site) => readSource(site, known, start, beijingDate(now)))
  );
  return {
    sources: results.map((x) => x.status),
    items: results.flatMap((x) => x.articles),
  };
}
export function fromModel(raw: string, items: Candidate[]) {
  const parsed = z
    .object({
      articles: z
        .array(
          analysis.extend({
            index: z
              .number()
              .int()
              .min(0)
              .max(items.length - 1),
          })
        )
        .max(5),
    })
    .parse(JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, "")));
  return parsed.articles.map(({ index, ...fields }) => {
    const { source, date, url } = items[index];
    return { ...fields, source, date, url };
  });
}
async function writeArticles(items: Candidate[], previous: InsightFeed | null) {
  const generic = process.env.LLM_PROVIDER === "generic-openai";
  const model = generic
    ? process.env.GENERIC_OPEN_AI_MODEL_PREF
    : process.env.OPEN_MODEL_PREF;
  const apiKey = generic
    ? process.env.GENERIC_OPEN_AI_API_KEY
    : process.env.OPEN_AI_KEY;
  const baseURL = generic ? process.env.GENERIC_OPEN_AI_BASE_PATH : undefined;
  if (!apiKey || !model || (generic && !baseURL))
    throw new Error("Missing model settings");
  const client = new OpenAI({
    apiKey,
    baseURL,
    timeout: 480000,
    maxRetries: 0,
  });
  const result = await client.chat.completions.create({
    max_tokens: 8192,
    response_format: { type: "json_object" },
    model,
    ...(generic && /^glm-/i.test(model)
      ? { thinking: { type: "disabled" } }
      : {}),
    messages: [
      {
        role: "system",
        content: [
          await resource("daily.md"),
          await resource("core-network.md"),
        ].join("\n"),
      },
      {
        role: "user",
        content: JSON.stringify({
          previous: previous?.articles.slice(0, 50).map((a) => a.title) ?? [],
          items: items.map((a, index) => ({ ...a, index })),
        }),
      },
    ],
  });
  console.info(
    "[insights] generation",
    result.choices[0]?.finish_reason,
    result.choices[0]?.message.content?.length
  );
  return fromModel(result.choices[0]?.message.content || "", items);
}
export async function generate() {
  if (mode() !== "blue") throw new Error("Generate requires blue mode");
  const previous = await readFeed();
  if (previous && beijingDate(new Date(previous.publishedAt)) === beijingDate())
    return;
  const { items, sources } = await gather(previous);
  console.info("[insights] sources", sources);
  if (
    !items.length &&
    sources.every(
      (x) => x.status === "unavailable" || x.status === "restricted"
    )
  )
    throw new Error("No readable sources");
  const fresh = items.length ? await writeArticles(items, previous) : [];
  const articles = [...(previous?.articles || [])];
  for (const a of fresh)
    if (!articles.some((x) => x.url === a.url || x.title === a.title))
      articles.push(a);
  articles.sort((a, b) => b.date.localeCompare(a.date));
  await saveFeed({
    version: 1,
    publishedAt: new Date().toISOString(),
    sources,
    articles: articles.slice(0, 600),
  });
  console.info("[insights] selected", fresh.length);
}
