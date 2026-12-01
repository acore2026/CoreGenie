import { z } from "zod";
import { SystemSettings } from "../../models/systemSettings.ts";
import { errorMessage } from "../../utils/errors/message.ts";
const hitSchema = z.object({
  title: z.string().optional(),
  url: z.string().optional(),
  content: z.string().optional(),
  text: z.string().optional(),
  publishedDate: z.string().optional(),
  type: z.string().optional(),
  resource_type: z.string().optional(),
  web_anchor: z.string().optional(),
  snippet: z.string().optional(),
});
type SearchHit = z.infer<typeof hitSchema>;
const searchResponse = z.object({
  results: z.array(hitSchema).nullish(),
  references: z.array(hitSchema.nullable()).nullish(),
  code: z.union([z.string(), z.number()]).optional(),
  message: z.string().optional(),
});

const SUPPORTED_SEARCH_PROVIDERS = Object.freeze([
  "tavily-search",
  "exa-search",
  "baidu-search",
  "searxng-engine",
  "duckduckgo-engine",
]);

function extractDuckDuckGoUrl(ddgLink: string) {
  if (!ddgLink) return ddgLink;
  try {
    const fullUrl = ddgLink.startsWith("//") ? `https:${ddgLink}` : ddgLink;
    const url = new URL(fullUrl);
    const actualUrl = url.searchParams.get("uddg");
    return actualUrl ? decodeURIComponent(actualUrl) : ddgLink;
  } catch {
    return ddgLink;
  }
}

function normalizeBaiduReferences(references: SearchHit[] = []) {
  if (!Array.isArray(references)) return [];
  const seenLinks = new Set();
  return references
    .filter((ref) => {
      if (!ref) return false;
      const type = String(ref.type || ref.resource_type || "web").toLowerCase();
      return type === "web";
    })
    .map((ref) => {
      const title = String(ref.title || ref.web_anchor || "").trim();
      const link = String(ref.url || "").trim();
      const snippet = String(ref.snippet || ref.content || "").trim();
      if (!title || !link || seenLinks.has(link)) return null;
      seenLinks.add(link);
      return { title, link, snippet };
    })
    .filter(Boolean);
}

async function tavilySearch(query: string) {
  if (!process.env.AGENT_TAVILY_API_KEY)
    return "Search is disabled and no content was found. Tavily API key is not configured.";

  try {
    const res = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: process.env.AGENT_TAVILY_API_KEY,
        query,
      }),
    });
    if (!res.ok) {
      throw new Error(
        `${res.status} - ${res.statusText}. params: ${JSON.stringify({ q: query })}`
      );
    }
    const response = searchResponse.parse(await res.json());
    const data = (response.results || []).map(({ title, url, content }) => ({
      title,
      link: url,
      snippet: content,
    }));
    if (data.length === 0)
      return "No information was found online for the search query.";
    return JSON.stringify(data);
  } catch (error) {
    console.error(`Tavily Search Error: ${errorMessage(error)}`);
    return `There was an error searching for content. ${errorMessage(error)}`;
  }
}

async function exaSearch(query: string) {
  if (!process.env.AGENT_EXA_API_KEY)
    return "Search is disabled and no content was found. Exa API key is not configured.";

  try {
    const res = await fetch("https://api.exa.ai/search", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": process.env.AGENT_EXA_API_KEY,
      },
      body: JSON.stringify({
        query,
        type: "auto",
        numResults: 10,
        contents: { text: true },
      }),
    });
    if (!res.ok) {
      throw new Error(
        `${res.status} - ${res.statusText}. params: ${JSON.stringify({ q: query })}`
      );
    }
    const response = searchResponse.parse(await res.json());
    const data = (response.results || []).map(
      ({ title, url, text, publishedDate }) => ({
        title,
        link: url,
        snippet: text,
        publishedDate,
      })
    );
    if (data.length === 0)
      return "No information was found online for the search query.";
    return JSON.stringify(data);
  } catch (error) {
    console.error(`Exa Search Error: ${errorMessage(error)}`);
    return `There was an error searching for content. ${errorMessage(error)}`;
  }
}

async function baiduSearch(query: string) {
  if (!process.env.AGENT_BAIDU_SEARCH_API_KEY)
    return "Search is disabled and no content was found. Baidu Search API key is not configured.";

  try {
    const res = await fetch(
      "https://qianfan.baidubce.com/v2/ai_search/web_search",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.AGENT_BAIDU_SEARCH_API_KEY}`,
          "X-Appbuilder-Authorization": `Bearer ${process.env.AGENT_BAIDU_SEARCH_API_KEY}`,
        },
        body: JSON.stringify({
          messages: [{ role: "user", content: query }],
          resource_type_filter: [{ type: "web", top_k: 10 }],
        }),
      }
    );
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(
        `${res.status} - ${res.statusText}. params: ${JSON.stringify({
          q: query,
          body: body.slice(0, 300),
        })}`
      );
    }
    const response = searchResponse.parse(await res.json());
    if ((response?.code || response?.message) && !response?.references)
      return `There was an error searching for content. ${response?.message || response?.code}`;

    const data = normalizeBaiduReferences(
      response.references?.filter((ref) => ref !== null)
    );
    if (data.length === 0)
      return "No information was found online for the search query.";
    return JSON.stringify(data);
  } catch (error) {
    console.error(`Baidu Search Error: ${errorMessage(error)}`);
    return `There was an error searching for content. ${errorMessage(error)}`;
  }
}

async function searxngSearch(query: string) {
  if (!process.env.AGENT_SEARXNG_API_URL)
    return "Search is disabled and no content was found. SearXNG API base URL is not configured.";

  let searchURL;
  try {
    searchURL = new URL(process.env.AGENT_SEARXNG_API_URL);
    searchURL.searchParams.append("q", query);
    searchURL.searchParams.append("format", "json");
  } catch (error) {
    console.error(`SearXNG Search: ${errorMessage(error)}`);
    return "Search is disabled and no content was found. SearXNG API base URL is invalid.";
  }

  try {
    const res = await fetch(searchURL.toString(), {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "anything-llm",
      },
    });
    if (!res.ok) {
      throw new Error(
        `${res.status} - ${res.statusText}. params: ${JSON.stringify({ url: searchURL.toString() })}`
      );
    }
    const response = searchResponse.parse(await res.json());
    const data = (response.results || []).map(
      ({ url, title, content, publishedDate }) => ({
        title,
        link: url,
        snippet: content,
        publishedDate,
      })
    );
    if (data.length === 0)
      return "No information was found online for the search query.";
    return JSON.stringify(data);
  } catch (error) {
    console.error(`SearXNG Search Error: ${errorMessage(error)}`);
    return `There was an error searching for content. ${errorMessage(error)}`;
  }
}

async function duckDuckGoSearch(query: string) {
  const searchURL = new URL("https://html.duckduckgo.com/html");
  searchURL.searchParams.append("q", query);

  try {
    const res = await fetch(searchURL.toString());
    if (!res.ok) {
      throw new Error(
        `${res.status} - ${res.statusText}. params: ${JSON.stringify({ url: searchURL.toString() })}`
      );
    }
    const html = await res.text();
    const data = [];
    const results = html.split('<div class="result results_links');
    for (let i = 1; i < results.length; i++) {
      const result = results[i];
      const titleMatch = result.match(
        /<a[^>]*class="result__a"[^>]*>(.*?)<\/a>/
      );
      const urlMatch = result.match(
        /<a[^>]*class="result__a"[^>]*href="([^"]*)">/
      );
      const snippetMatch = result.match(
        /<a[^>]*class="result__snippet"[^>]*>(.*?)<\/a>/
      );
      const title = titleMatch ? titleMatch[1].trim() : "";
      const link = extractDuckDuckGoUrl(urlMatch ? urlMatch[1] : "");
      const snippet = snippetMatch
        ? snippetMatch[1].replace(/<\/?b>/g, "").trim()
        : "";
      if (title && link && snippet) data.push({ title, link, snippet });
    }
    if (data.length === 0)
      return "No information was found online for the search query.";
    return JSON.stringify(data);
  } catch (error) {
    console.error(`DuckDuckGo Search Error: ${errorMessage(error)}`);
    return "There was an error searching DuckDuckGo.";
  }
}

const PROVIDERS: Record<string, (query: string) => Promise<string>> = {
  "tavily-search": tavilySearch,
  "exa-search": exaSearch,
  "baidu-search": baiduSearch,
  "searxng-engine": searxngSearch,
  "duckduckgo-engine": duckDuckGoSearch,
};

async function searchWeb(query: string) {
  const provider =
    (await SystemSettings.get({ label: "agent_search_provider" }))?.value ??
    "duckduckgo-engine";
  const runner = PROVIDERS[provider] || duckDuckGoSearch;
  return runner(query);
}

export { SUPPORTED_SEARCH_PROVIDERS, searchWeb };
