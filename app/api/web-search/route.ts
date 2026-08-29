import { NextRequest, NextResponse } from "next/server";
import type { Evidence } from "../../../lib/types";

export const runtime = "nodejs";
export const maxDuration = 120;

const deepSeekEndpoint = "https://api.deepseek.com/chat/completions";
const userAgent = "PrecedentStudio/1.1 (temporary source-grounded architectural research)";
const MAX_SEARCH_ROUND = 5;
const dimensionCache = new Map<string, { expiresAt: number; value: SearchDimensions }>();

type Provider = "ArchDaily" | "gooood" | "Wikipedia" | "Web";
type SourcePage = { id: string; title: string; text: string; url: string; imageUrl?: string; imageUrls?: string[]; provider: Provider; lexicalScore?: number };
type SearchDimensions = { buildingTypes: string[]; contexts: string[]; operations: string[]; intentions: string[]; constraints: string[]; archdailyQueries: string[]; fallbackQueryEn: string };
type WikiPage = { pageid: number; title: string; extract?: string; fullurl?: string; thumbnail?: { source?: string }; original?: { source?: string } };
type ArchDailyImage = { url_large?: string; url_medium?: string; url_slideshow?: string };
type ArchDailyHit = {
  document_id?: string;
  title?: string;
  url?: string;
  year?: string;
  location?: string;
  meta_description?: string;
  categories?: unknown;
  featured_images?: ArchDailyImage;
  miniatures?: ArchDailyImage[];
};

const normalise = (value: string) => value.replace(/\s+/g, " ").trim();
const categoryText = (value: unknown): string => {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(categoryText).filter(Boolean).join(" ");
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record.name === "string") return record.name;
    return Object.values(record).map(categoryText).filter(Boolean).join(" ");
  }
  return "";
};
const decodeEntities = (value: string) => value
  .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)))
  .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number.parseInt(code, 10)))
  .replace(/&nbsp;|&#160;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'");
const stripHtml = (value: string) => normalise(decodeEntities(value).replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " "));

const isSafePublicUrl = (value: string) => {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return ["http:", "https:"].includes(url.protocol) && host !== "localhost" && host !== "0.0.0.0" && host !== "::1"
      && !host.startsWith("127.") && !host.startsWith("10.") && !host.startsWith("192.168.") && !host.startsWith("169.254.") && !/^172\.(1[6-9]|2\d|3[01])\./.test(host);
  } catch { return false; }
};

const isPlausibleArchitectureSource = (value: string) => {
  try {
    const parsed = new URL(value);
    const host = parsed.hostname.toLowerCase();
    if (/\/search(\/|$)/i.test(parsed.pathname)) return false;
    return ["archdaily.cn", "archdaily.com", "dezeen.com", "designboom.com", "architizer.com", "landezine.com", "world-architects.com", "divisare.com", "architectural-review.com", "architectmagazine.com", "archinect.com", "e-architect.com", "metalocus.es", "gooood.cn", "archiposition.com", "ikuku.cn"]
      .some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
  } catch { return false; }
};

function jsonLdArticleBody(html: string) {
  const findBody = (value: unknown): string => {
    if (!value || typeof value !== "object") return "";
    if (Array.isArray(value)) return value.map(findBody).find(Boolean) ?? "";
    const record = value as Record<string, unknown>;
    if (typeof record.articleBody === "string") return record.articleBody;
    return Object.values(record).map(findBody).find(Boolean) ?? "";
  };
  for (const match of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const body = findBody(JSON.parse(decodeEntities(match[1])));
      if (body.length > 300) return normalise(body);
    } catch { /* ignore malformed JSON-LD */ }
  }
  return "";
}

function articleText(html: string) {
  const structured = jsonLdArticleBody(html);
  if (structured) return structured.slice(0, 14_000);
  const cleaned = html.replace(/<(script|style|nav|header|footer|aside|form|svg|noscript)[^>]*>[\s\S]*?<\/\1>/gi, " ").replace(/<!--([\s\S]*?)-->/g, " ");
  const article = cleaned.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1] ?? cleaned.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1] ?? cleaned;
  const lines = decodeEntities(article.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|section|h[1-6]|li|blockquote)>/gi, "\n").replace(/<[^>]+>/g, " "))
    .split(/\n+/).map(normalise).filter((line) => line.length > 18 && !/^(收藏|分享|阅读更多|广告|登录|注册|项目图片|新闻工作机会)/i.test(line));
  return [...new Set(lines)].join("\n").slice(0, 14_000);
}

function pageImages(html: string, baseUrl: string) {
  const candidates = [
    ...[...html.matchAll(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)/gi)].map((match) => match[1]),
    ...[...html.matchAll(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/gi)].map((match) => match[1]),
    ...[...html.matchAll(/<img[^>]+(?:data-src|data-original|src)=["']([^"']+)/gi)].map((match) => match[1]),
  ];
  return [...new Set(candidates.flatMap((candidate) => {
    try {
      const url = new URL(decodeEntities(candidate), baseUrl).toString();
      return /^https?:/i.test(url) && !/logo|avatar|icon|pixel|tracker/i.test(url) ? [url] : [];
    } catch { return []; }
  }))].slice(0, 12);
}

async function readPublicPage(rawUrl: string, title: string, id: string, description = "", provider: Provider = "Web"): Promise<SourcePage | null> {
  if (!title || !isSafePublicUrl(rawUrl) || !isPlausibleArchitectureSource(rawUrl)) return null;
  try {
    const response = await fetch(rawUrl, { signal: AbortSignal.timeout(12_000), redirect: "follow", headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36", Accept: "text/html,application/xhtml+xml" } });
    if (!response.ok || !(response.headers.get("content-type") ?? "").includes("text/html")) throw new Error("Unreadable result");
    const html = (await response.text()).slice(0, 1_500_000);
    const text = articleText(html);
    if (text.length < 280) throw new Error("Insufficient article text");
    const pageTitle = stripHtml(html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i)?.[1] ?? html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? title)
      .replace(/\s*[|–-]\s*(ArchDaily|gooood).*$/i, "").trim() || title;
    const images = pageImages(html, response.url);
    return { id, title: pageTitle, text, url: response.url, imageUrl: images[0] ?? "", imageUrls: images, provider };
  } catch {
    if (description.length < 160) return null;
    return { id, title, text: description, url: rawUrl, provider };
  }
}

const sourceKey = (url: string) => url.replace(/[?#].*$/, "").replace(/\/$/, "").toLowerCase();

async function archDailyPages(queries: string[], limit: number, excludedUrls = new Set<string>(), searchRound = 0): Promise<SourcePage[]> {
  const hits: (ArchDailyHit & { discoveryRank: number })[] = [];
  const offset = queries.length ? searchRound % queries.length : 0;
  const roundQueries = [...queries.slice(offset), ...queries.slice(0, offset)].slice(0, 4);
  for (const query of roundQueries) {
    try {
      // ArchDaily's Chinese search page is a client-side shell. Its public project
      // endpoint returns the actual Chinese catalogue records and image metadata.
      const endpoint = new URL("https://www.archdaily.com/search/api/v1/cn/projects");
      endpoint.searchParams.set("q", query);
      endpoint.searchParams.set("page", String(searchRound + 1));
      const response = await fetch(endpoint, {
        signal: AbortSignal.timeout(18_000),
        headers: { "User-Agent": userAgent, Accept: "application/json" },
      });
      if (!response.ok) continue;
      const payload = await response.json() as { results?: ArchDailyHit[] };
      hits.push(...(payload.results ?? []).map((hit, index) => ({ ...hit, discoveryRank: index })));
    } catch { /* other dimensions and fallbacks remain available */ }
  }

  const uniqueHits = [...new Map(hits.flatMap((hit) => {
    const url = String(hit.url ?? "").trim();
    if (!url || !isSafePublicUrl(url) || excludedUrls.has(sourceKey(url))) return [];
    return [[sourceKey(url), hit] as const];
  })).values()];
  const queryTerms = queries.join(" ").toLowerCase().split(/[\s，。、“”‘’：；！？,.!?;:()（）/]+/).filter((term) => term.length > 1);
  const selected = uniqueHits.map((hit) => {
    const searchable = `${hit.title ?? ""} ${hit.location ?? ""} ${hit.meta_description ?? ""} ${categoryText(hit.categories)}`.toLowerCase();
    const discoveryScore = queryTerms.reduce((score, term) => score + (searchable.includes(term) ? 1 : 0), 0) - hit.discoveryRank * .015;
    return { hit, discoveryScore };
  }).sort((a, b) => b.discoveryScore - a.discoveryScore).slice(0, Math.max(limit + 4, 12));

  const pages = await Promise.all(selected.map(async ({ hit }, index) => {
    const url = String(hit.url ?? "").trim();
    const apiImages = [hit.featured_images, ...(hit.miniatures ?? [])].flatMap((image) => [image?.url_large || image?.url_slideshow || image?.url_medium || ""]).filter(Boolean);
    const id = `archdaily-${hit.document_id || index}-${Buffer.from(url).toString("base64url").slice(0, 12)}`;
    const description = normalise(decodeEntities(String(hit.meta_description ?? "")));
    const page = await readPublicPage(url, String(hit.title ?? "ArchDaily project"), id, description, "ArchDaily");
    if (!page) return null;
    const images = [...new Set([...apiImages, ...(page.imageUrls ?? [])])].slice(0, 12);
    return { ...page, imageUrl: images[0] ?? page.imageUrl ?? "", imageUrls: images };
  }));
  return pages.filter(Boolean).slice(0, limit) as SourcePage[];
}

async function goooodPages(searchText: string, limit: number): Promise<SourcePage[]> {
  const searchUrl = new URL("https://www.gooood.cn/search");
  searchUrl.searchParams.set("q", searchText);
  const response = await fetch(searchUrl, { signal: AbortSignal.timeout(14_000), headers: { "User-Agent": userAgent } });
  if (!response.ok) return [];
  const paths = [...(await response.text()).matchAll(/href=["']([^"'?#]+\.htm)["']/gi)].map((match) => match[1]);
  const pages = await Promise.all([...new Set(paths)].slice(0, limit).map((path, index) => {
    const url = new URL(path, "https://www.gooood.cn").toString();
    return readPublicPage(url, decodeURIComponent(path.split("/").pop()?.replace(/\.htm$/i, "").replace(/-/g, " ") ?? "gooood project"), `gooood-${index}-${Buffer.from(url).toString("base64url").slice(0, 16)}`, "", "gooood");
  }));
  return pages.filter((page): page is SourcePage => Boolean(page));
}

async function wikipediaPages(searchText: string, limit: number): Promise<SourcePage[]> {
  const url = new URL("https://en.wikipedia.org/w/api.php");
  Object.entries({ action: "query", generator: "search", gsrsearch: `${searchText} architecture building`, gsrnamespace: "0", gsrlimit: String(limit), prop: "extracts|pageimages|info", explaintext: "1", exchars: "7000", piprop: "thumbnail|original", pithumbsize: "1200", inprop: "url", format: "json", origin: "*" }).forEach(([key, value]) => url.searchParams.set(key, value));
  const response = await fetch(url, { signal: AbortSignal.timeout(12_000), headers: { "User-Agent": userAgent } });
  if (!response.ok) return [];
  const payload = await response.json();
  return (Object.values(payload.query?.pages ?? {}) as WikiPage[]).filter((page) => page.extract && page.extract.length > 280).slice(0, limit).map((page) => ({
    id: `wiki-${page.pageid}`, title: page.title, text: page.extract!.slice(0, 12_000), url: page.fullurl || `https://en.wikipedia.org/?curid=${page.pageid}`,
    imageUrl: page.thumbnail?.source || page.original?.source || "", imageUrls: [page.thumbnail?.source || page.original?.source || ""].filter(Boolean), provider: "Wikipedia" as const,
  }));
}

const list = (value: unknown, max = 6) => Array.isArray(value) ? value.map((item) => String(item).trim()).filter(Boolean).slice(0, max) : [];

async function deriveDimensions(apiKey: string, originalQuery: string, englishQuery: string): Promise<SearchDimensions> {
  const cacheKey = `${originalQuery}\n${englishQuery}`.toLowerCase();
  const cached = dimensionCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  try {
    const response = await fetch(deepSeekEndpoint, { method: "POST", signal: AbortSignal.timeout(20_000), headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" }, body: JSON.stringify({
      model: process.env.DEEPSEEK_MODEL ?? "deepseek-chat", temperature: 0, max_tokens: 520, response_format: { type: "json_object" },
      messages: [
        { role: "system", content: "Decompose an architectural precedent inquiry for public-source retrieval. Preserve every explicit constraint. Separate building/program types, site or spatial contexts, concrete architectural operations, documented intentions, and other constraints. Do not invent a hidden intention. Produce 2-4 concise Chinese ArchDaily search queries; each should combine different explicit dimensions instead of copying the whole sentence. Also produce one concise English fallback query. Return JSON only: {buildingTypes:string[],contexts:string[],operations:string[],intentions:string[],constraints:string[],archdailyQueries:string[],fallbackQueryEn:string}." },
        { role: "user", content: JSON.stringify({ originalQuery, englishQuery }) },
      ],
    }) });
    if (!response.ok) throw new Error("dimension generation failed");
    const parsed = JSON.parse((await response.json()).choices?.[0]?.message?.content ?? "{}");
    const value = { buildingTypes: list(parsed.buildingTypes), contexts: list(parsed.contexts), operations: list(parsed.operations), intentions: list(parsed.intentions), constraints: list(parsed.constraints), archdailyQueries: list(parsed.archdailyQueries, 4).length ? list(parsed.archdailyQueries, 4) : [originalQuery], fallbackQueryEn: String(parsed.fallbackQueryEn ?? englishQuery).trim().slice(0, 220) };
    dimensionCache.set(cacheKey, { expiresAt: Date.now() + 30 * 60_000, value });
    return value;
  } catch {
    return { buildingTypes: [], contexts: [], operations: [], intentions: [], constraints: [], archdailyQueries: [originalQuery], fallbackQueryEn: englishQuery };
  }
}

function pageScore(page: SourcePage, dimensions: SearchDimensions, originalQuery: string) {
  const haystack = `${page.title} ${page.text}`.toLowerCase();
  const groups = [dimensions.buildingTypes, dimensions.contexts, dimensions.operations, dimensions.intentions, dimensions.constraints];
  const dimensionScore = groups.reduce((total, group, index) => total + group.reduce((sum, term) => sum + (haystack.includes(term.toLowerCase()) ? (index === 2 || index === 3 ? 3 : 2) : 0), 0), 0);
  const terms = normalise(originalQuery).toLowerCase().split(/[\s，。、“”‘’：；！？,.!?;:()（）/]+/).filter((term) => term.length > 1);
  return dimensionScore + terms.reduce((sum, term) => sum + (haystack.includes(term) ? .35 : 0), 0) + (page.provider === "ArchDaily" ? 2 : 0);
}

export async function POST(request: NextRequest) {
  const body = await request.json() as { query?: string; retrievalQueryEn?: string; limit?: number; excludeUrls?: string[]; searchRound?: number };
  const originalQuery = String(body.query ?? "").trim();
  const searchText = String(body.retrievalQueryEn || originalQuery).trim();
  if (!searchText) return NextResponse.json({ error: "Query is required" }, { status: 400 });
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "Web evidence extraction is not configured" }, { status: 503 });
  const limit = Math.min(16, Math.max(8, Number(body.limit) || 12));
  const searchRound = Math.min(MAX_SEARCH_ROUND, Math.max(0, Math.floor(Number(body.searchRound) || 0)));
  const excludedUrls = new Set((body.excludeUrls ?? []).map((url) => sourceKey(String(url))));

  try {
    const dimensions = await deriveDimensions(apiKey, originalQuery || searchText, searchText);
    let pages = await archDailyPages(dimensions.archdailyQueries, Math.max(limit, 12), excludedUrls, searchRound);
    if (pages.length < limit) {
      const fallback = await Promise.allSettled([
        goooodPages([dimensions.buildingTypes[0], dimensions.contexts[0], dimensions.operations[0]].filter(Boolean).join(" ") || originalQuery, Math.ceil(limit / 2)),
        wikipediaPages(dimensions.fallbackQueryEn, Math.ceil(limit / 2)),
      ]);
      pages.push(...fallback.flatMap((result) => result.status === "fulfilled" ? result.value : []));
    }
    const seen = new Set<string>();
    pages = pages.filter((page) => {
      const key = sourceKey(page.url);
      if (seen.has(key) || excludedUrls.has(key)) return false;
      seen.add(key);
      return true;
    }).map((page) => ({ ...page, lexicalScore: pageScore(page, dimensions, originalQuery || searchText) })).sort((a, b) => (b.lexicalScore ?? 0) - (a.lexicalScore ?? 0)).slice(0, Math.max(limit, 12));
    if (!pages.length) return NextResponse.json({ evidence: [], searched: 0, verified: 0, providers: [], dimensions, searchRound, nextRound: searchRound + 1, hasMore: searchRound < MAX_SEARCH_ROUND });

    const compactPages = pages.map(({ id, title, text, url, provider, lexicalScore }) => ({ id, title, text: text.slice(0, 5000), url, provider, lexicalScore }));
    const modelResponse = await fetch(deepSeekEndpoint, { method: "POST", signal: AbortSignal.timeout(45_000), headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" }, body: JSON.stringify({
      model: process.env.DEEPSEEK_MODEL ?? "deepseek-chat", temperature: 0, max_tokens: 3200, response_format: { type: "json_object" },
      messages: [
        { role: "system", content: "Rank and extract source-grounded architectural precedent evidence for the full user inquiry. Evaluate every explicit dimension and do not average away a concrete operation or constraint. Return at most one proposition per page. Strategy is a concrete architectural operation. Intention is a design purpose explicitly supported by the same supplied text. quote must be copied verbatim and contiguously from the page. Skip collection pages, interviews without project evidence, navigation text, unrelated pages, and unsupported intentions. Give relevance 0-3 and concise matchedDimensions. Return JSON only: {items:[{id:string,project:string,strategy:string,intention:string,quote:string,relevance:number,matchedDimensions:string[]}]}" },
        { role: "user", content: JSON.stringify({ fullQuery: originalQuery || searchText, dimensions, pages: compactPages }) },
      ],
    }) });
    if (!modelResponse.ok) throw new Error(`DeepSeek returned ${modelResponse.status}`);
    const parsed = JSON.parse((await modelResponse.json()).choices?.[0]?.message?.content ?? "{}");
    const extracted = Array.isArray(parsed.items) ? parsed.items : [];
    const byId = new Map(pages.map((page) => [page.id, page]));
    const projectSeen = new Set<string>();
    const capturedAt = new Date().toISOString();
    const evidence = (extracted.flatMap((entry: Record<string, unknown>, index: number): Evidence[] => {
      const page = byId.get(String(entry.id ?? ""));
      const strategy = String(entry.strategy ?? "").trim();
      const intention = String(entry.intention ?? "").trim();
      const quote = String(entry.quote ?? "").trim();
      const relevance = Number(entry.relevance ?? 0);
      if (!page || relevance < 2 || !strategy || !intention || !quote || !normalise(page.text).includes(normalise(quote))) return [];
      const project = String(entry.project ?? "").trim() || page.title;
      const projectKey = project.toLowerCase().replace(/\s+/g, " ");
      if (projectSeen.has(projectKey)) return [];
      projectSeen.add(projectKey);
      return [{ id: `WEB_${page.id}_${index}`, projectId: `WEB_${page.id}`, project, family: "Online precedent", region: "", year: "", strategy, target: "", intention, condition: "", quote,
        sourceUrl: page.url, imageUrl: page.imageUrl || "", imageUrls: page.imageUrls ?? (page.imageUrl ? [page.imageUrl] : []), imageDescriptionUrl: page.url,
        imageLicense: "See source page", imageArtist: "", fullText: page.text, sourceKind: "web", sourceProvider: page.provider, capturedAt,
        verificationStatus: "machine_verified", relevance, matchedDimensions: list(entry.matchedDimensions, 8) }];
    }) as Evidence[]).sort((a: Evidence, b: Evidence) => (b.relevance ?? 0) - (a.relevance ?? 0)).slice(0, limit);

    return NextResponse.json({ evidence, searched: pages.length, verified: evidence.length, providers: [...new Set(pages.map((page) => page.provider))], dimensions, searchRound, nextRound: searchRound + 1, hasMore: searchRound < MAX_SEARCH_ROUND });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Web search failed", evidence: [] }, { status: 502 });
  }
}
