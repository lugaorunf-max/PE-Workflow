import { NextRequest, NextResponse } from "next/server";

const deepSeekEndpoint = "https://api.deepseek.com/chat/completions";
const userAgent = "PrecedentStudio/1.0 (source-grounded architectural research demo)";

type SourcePage = { id: string; title: string; text: string; url: string; imageUrl?: string; provider: "gooood" | "Wikipedia" | "Web" };
type WikiPage = { pageid: number; title: string; extract?: string; fullurl?: string; thumbnail?: { source?: string }; original?: { source?: string } };

const normalise = (value: string) => value.replace(/\s+/g, " ").trim();
const decodeXml = (value: string) => value.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'");
const stripHtml = (value: string) => normalise(decodeXml(value).replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " "));

const isSafePublicUrl = (value: string) => {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return ["http:", "https:"].includes(url.protocol) && host !== "localhost" && host !== "0.0.0.0" && host !== "::1"
      && !host.startsWith("127.") && !host.startsWith("10.") && !host.startsWith("192.168.") && !host.startsWith("169.254.")
      && !/^172\.(1[6-9]|2\d|3[01])\./.test(host);
  } catch { return false; }
};

const isPlausibleArchitectureSource = (value: string) => {
  try {
    const parsed = new URL(value);
    const host = parsed.hostname.toLowerCase();
    if (/\/search(\/|$)/i.test(parsed.pathname)) return false;
    const architectureSources = [
      "archdaily.com", "dezeen.com", "designboom.com", "architizer.com", "landezine.com", "world-architects.com",
      "divisare.com", "architectural-review.com", "architectmagazine.com", "archinect.com", "e-architect.com",
      "metalocus.es", "aasarchitecture.com", "inhabitat.com", "wallpaper.com", "domusweb.it", "detail.de",
      "design-milk.com", "architecturelab.net", "designboom.cn", "gooood.cn", "archiposition.com", "ikuku.cn",
    ];
    return architectureSources.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
  } catch { return false; }
};

async function readPublicPage(rawUrl: string, title: string, id: string, description = "", provider: SourcePage["provider"] = "Web"): Promise<SourcePage | null> {
  if (!title || !isSafePublicUrl(rawUrl) || !isPlausibleArchitectureSource(rawUrl)) return null;
  try {
    const pageResponse = await fetch(rawUrl, { signal: AbortSignal.timeout(10_000), redirect: "follow", headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125 Safari/537.36", Accept: "text/html,application/xhtml+xml" } });
    const contentType = pageResponse.headers.get("content-type") ?? "";
    if (!pageResponse.ok || !contentType.includes("text/html")) throw new Error("Unreadable result");
    const html = (await pageResponse.text()).slice(0, 600_000);
    const text = stripHtml(html).slice(0, 5200);
    if (text.length < 240) throw new Error("Insufficient text");
    const pageTitle = stripHtml(
      html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i)?.[1]
        ?? html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]
        ?? title,
    ).replace(/\s*[|–-]\s*gooood.*$/i, "").trim() || title;
    const rawImage = decodeXml(html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)/i)?.[1] ?? html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i)?.[1] ?? "");
    let imageUrl = "";
    try { if (rawImage) imageUrl = new URL(rawImage, pageResponse.url).toString(); } catch { /* optional image */ }
    return { id, title: pageTitle, text, url: pageResponse.url, imageUrl, provider };
  } catch {
    if (description.length < 120) return null;
    return { id, title, text: description, url: rawUrl, provider };
  }
}

async function goooodPages(searchText: string, limit: number): Promise<SourcePage[]> {
  const searchUrl = new URL("https://www.gooood.cn/search");
  searchUrl.searchParams.set("q", searchText);
  const response = await fetch(searchUrl, { signal: AbortSignal.timeout(16_000), headers: { "User-Agent": "Mozilla/5.0" } });
  if (!response.ok) throw new Error(`gooood returned ${response.status}`);
  const html = await response.text();
  const paths = [...html.matchAll(/href=["']([^"'?#]+\.htm)["']/gi)]
    .map((match) => match[1])
    .filter((path, index, all) => all.indexOf(path) === index)
    .slice(0, limit * 2);
  const pages = await Promise.all(paths.map((path, index) => {
    const url = new URL(path, "https://www.gooood.cn").toString();
    const slugTitle = decodeURIComponent(path.split("/").pop()?.replace(/\.htm$/i, "").replace(/-/g, " ") ?? "gooood project");
    return readPublicPage(url, slugTitle, `gooood-${index}-${Buffer.from(url).toString("base64url").slice(0, 16)}`, "", "gooood");
  }));
  return pages.filter((page): page is SourcePage => Boolean(page)).slice(0, limit);
}

async function wikipediaPages(searchText: string, limit: number): Promise<SourcePage[]> {
  const url = new URL("https://en.wikipedia.org/w/api.php");
  Object.entries({ action: "query", generator: "search", gsrsearch: `${searchText} architecture building`, gsrnamespace: "0", gsrlimit: String(limit), prop: "extracts|pageimages|info", explaintext: "1", exchars: "5200", piprop: "thumbnail|original", pithumbsize: "1000", inprop: "url", format: "json", origin: "*" }).forEach(([key, value]) => url.searchParams.set(key, value));
  const response = await fetch(url, { signal: AbortSignal.timeout(12_000), headers: { "User-Agent": userAgent } });
  if (!response.ok) throw new Error(`Wikipedia returned ${response.status}`);
  const payload = await response.json();
  return (Object.values(payload.query?.pages ?? {}) as WikiPage[]).filter((page) => page.extract && page.extract.length > 240).slice(0, limit).map((page) => ({
    id: `wiki-${page.pageid}`, title: page.title, text: page.extract!.slice(0, 5200), url: page.fullurl || `https://en.wikipedia.org/?curid=${page.pageid}`,
    imageUrl: page.thumbnail?.source || page.original?.source || "", provider: "Wikipedia" as const,
  }));
}

async function duckDuckGoPages(searchText: string, limit: number): Promise<SourcePage[]> {
  const searchUrl = new URL("https://lite.duckduckgo.com/lite/");
  searchUrl.searchParams.set("q", `${searchText} architecture project design`);
  const response = await fetch(searchUrl, { signal: AbortSignal.timeout(14_000), headers: { "User-Agent": "Mozilla/5.0" } });
  if (!response.ok) throw new Error(`DuckDuckGo returned ${response.status}`);
  const html = await response.text();
  const matches = [...html.matchAll(/<a[^>]+href="([^"]+)"[^>]*class=['"]result-link['"][^>]*>([\s\S]*?)<\/a>/gi)].slice(0, limit * 3);
  const pages = await Promise.all(matches.map(async (match, index) => {
    const wrappedUrl = decodeXml(match[1]);
    const title = stripHtml(match[2]);
    let rawUrl = wrappedUrl;
    try {
      const parsed = new URL(wrappedUrl, "https://duckduckgo.com");
      rawUrl = parsed.searchParams.get("uddg") || parsed.toString();
    } catch { return null; }
    return readPublicPage(rawUrl, title, `duck-${index}-${Buffer.from(rawUrl).toString("base64url").slice(0, 16)}`);
  }));
  return pages.filter((page): page is SourcePage => Boolean(page)).slice(0, limit);
}

async function bingPages(searchText: string, limit: number): Promise<SourcePage[]> {
  const searchUrl = new URL("https://cn.bing.com/search");
  searchUrl.searchParams.set("format", "rss");
  searchUrl.searchParams.set("q", `${searchText} architecture project design`);
  const response = await fetch(searchUrl, { signal: AbortSignal.timeout(14_000), headers: { "User-Agent": userAgent } });
  if (!response.ok) throw new Error(`Bing returned ${response.status}`);
  const xml = await response.text();
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].slice(0, limit * 2);
  const pages = await Promise.all(items.map(async (match, index): Promise<SourcePage | null> => {
    const item = match[1];
    const title = decodeXml(item.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "").trim();
    const rawUrl = decodeXml(item.match(/<link>([\s\S]*?)<\/link>/i)?.[1] ?? "").trim();
    const description = stripHtml(item.match(/<description>([\s\S]*?)<\/description>/i)?.[1] ?? "");
    if (!title || !isSafePublicUrl(rawUrl)) return null;
    return readPublicPage(rawUrl, title, `bing-${index}-${Buffer.from(rawUrl).toString("base64url").slice(0, 16)}`, description);
  }));
  return pages.filter((page): page is SourcePage => Boolean(page)).slice(0, limit);
}

async function deriveSearchTerms(apiKey: string, originalQuery: string, englishQuery: string) {
  try {
    const response = await fetch(deepSeekEndpoint, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(18_000),
      body: JSON.stringify({
        model: process.env.DEEPSEEK_MODEL ?? "deepseek-chat",
        temperature: 0,
        max_tokens: 180,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: "Convert an architectural exploration question into broad public web-search keywords. For goooodQueryZh choose EXACTLY 2 broad Chinese nouns: one building/program type and one site or spatial condition. Omit detailed strategies such as cantilever, setback, material, or performance because gooood requires broad terms. Example: 滨水 博物馆. For webQueryEn use 3-6 concise English terms and may retain a strategy. Do not answer the question. Return JSON only: {goooodQueryZh:string,webQueryEn:string}." },
          { role: "user", content: JSON.stringify({ originalQuery, englishQuery }) },
        ],
      }),
    });
    if (!response.ok) throw new Error("Search term generation failed");
    const payload = await response.json();
    const parsed = JSON.parse(payload.choices?.[0]?.message?.content ?? "{}");
    return {
      zh: String(parsed.goooodQueryZh ?? originalQuery).trim().slice(0, 160),
      en: String(parsed.webQueryEn ?? englishQuery).trim().slice(0, 180),
    };
  } catch {
    return { zh: originalQuery.slice(0, 160), en: englishQuery.slice(0, 180) };
  }
}

export async function POST(request: NextRequest) {
  const body = await request.json() as { query?: string; retrievalQueryEn?: string; limit?: number };
  const searchText = (body.retrievalQueryEn || body.query || "").trim();
  if (!searchText) return NextResponse.json({ error: "Query is required" }, { status: 400 });
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "Web evidence extraction is not configured" }, { status: 503 });
  const limit = Math.min(16, Math.max(8, Number(body.limit) || 12));

  try {
    const searchTerms = await deriveSearchTerms(apiKey, String(body.query ?? searchText), searchText);
    const settled = await Promise.allSettled([
      goooodPages(searchTerms.zh, limit),
      wikipediaPages(searchTerms.en, limit),
      duckDuckGoPages(searchTerms.en, limit),
      bingPages(searchTerms.en, limit),
    ]);
    const combined = settled.flatMap((result) => result.status === "fulfilled" ? result.value : []);
    const seen = new Set<string>();
    const pages = combined.filter((page) => {
      const key = `${page.title.toLowerCase()}|${page.url.toLowerCase()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, limit);
    if (!pages.length) {
      const failures = settled.flatMap((result) => result.status === "rejected" ? [String(result.reason)] : []);
      return NextResponse.json({ error: failures.join("; ") || "No readable public sources found", evidence: [], searched: 0 }, { status: 502 });
    }

    const compactPages = pages.map(({ id, title, text, url, provider }) => ({ id, title, text, url, provider }));
    const modelResponse = await fetch(deepSeekEndpoint, {
      method: "POST", headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" }, signal: AbortSignal.timeout(40_000),
      body: JSON.stringify({ model: process.env.DEEPSEEK_MODEL ?? "deepseek-chat", temperature: 0, max_tokens: 2600, response_format: { type: "json_object" }, messages: [
        { role: "system", content: "Extract source-grounded architectural precedent evidence from supplied public source text for the user query. Return at most one proposition per page. If a page is a collection, identify the specific project supported by the selected quote. Strategy is a concrete architectural operation; intention is the design purpose explicitly supported by the quote. quote MUST be copied verbatim and contiguously from the supplied page text. Never use general knowledge or infer an unsupported intention. Skip pages without a useful supported architectural proposition. Return JSON only: {items:[{id:string,project:string,strategy:string,intention:string,quote:string}]}" },
        { role: "user", content: JSON.stringify({ query: searchText, pages: compactPages }) },
      ] }),
    });
    if (!modelResponse.ok) throw new Error(`DeepSeek returned ${modelResponse.status}`);
    const payload = await modelResponse.json();
    const parsed = JSON.parse(payload.choices?.[0]?.message?.content ?? "{}");
    const extracted = Array.isArray(parsed.items) ? parsed.items : [];
    const byId = new Map(pages.map((page) => [page.id, page]));
    const capturedAt = new Date().toISOString();
    const evidence = extracted.flatMap((entry: { id?: unknown; project?: unknown; strategy?: unknown; intention?: unknown; quote?: unknown }, index: number) => {
      const page = byId.get(String(entry.id ?? ""));
      const strategy = String(entry.strategy ?? "").trim();
      const intention = String(entry.intention ?? "").trim();
      const quote = String(entry.quote ?? "").trim();
      if (!page || !strategy || !intention || !quote || !normalise(page.text).includes(normalise(quote))) return [];
      const project = String(entry.project ?? "").trim() || page.title;
      return [{ id: `WEB_${page.id}_${index}`, projectId: `WEB_${page.id}`, project, family: "Online precedent", region: "", year: "", strategy, target: "", intention, condition: "", quote,
        sourceUrl: page.url, imageUrl: page.imageUrl || "", imageUrls: page.imageUrl ? [page.imageUrl] : [], imageDescriptionUrl: page.url, imageLicense: "See source page", imageArtist: "", fullText: page.text,
        sourceKind: "web", sourceProvider: page.provider, capturedAt, verificationStatus: "machine_verified" }];
    });
    return NextResponse.json({ evidence, searched: pages.length, verified: evidence.length, providers: [...new Set(pages.map((page) => page.provider))], searchTerms });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Web search failed", evidence: [] }, { status: 502 });
  }
}
