import { NextRequest, NextResponse } from "next/server";

const deepSeekEndpoint = "https://api.deepseek.com/chat/completions";

type WikiPage = {
  pageid: number;
  title: string;
  extract?: string;
  fullurl?: string;
  thumbnail?: { source?: string };
  original?: { source?: string };
};

const normalise = (value: string) => value.replace(/\s+/g, " ").trim();

export async function POST(request: NextRequest) {
  const body = await request.json() as { query?: string; retrievalQueryEn?: string; limit?: number };
  const searchText = (body.retrievalQueryEn || body.query || "").trim();
  if (!searchText) return NextResponse.json({ error: "Query is required" }, { status: 400 });
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "Web evidence extraction is not configured" }, { status: 503 });

  const url = new URL("https://en.wikipedia.org/w/api.php");
  Object.entries({
    action: "query",
    generator: "search",
    gsrsearch: `${searchText} architecture building`,
    gsrnamespace: "0",
    gsrlimit: "16",
    prop: "extracts|pageimages|info",
    explaintext: "1",
    exchars: "4200",
    piprop: "thumbnail|original",
    pithumbsize: "1000",
    inprop: "url",
    format: "json",
    origin: "*",
  }).forEach(([key, value]) => url.searchParams.set(key, value));

  try {
    const wikiResponse = await fetch(url, { signal: AbortSignal.timeout(18_000), headers: { "User-Agent": "PrecedentStudio/1.0 (source-grounded research demo)" } });
    if (!wikiResponse.ok) throw new Error(`Wikipedia returned ${wikiResponse.status}`);
    const wiki = await wikiResponse.json();
    const pages = (Object.values(wiki.query?.pages ?? {}) as WikiPage[])
      .filter((page) => page.extract && page.extract.length > 180)
      .slice(0, Math.min(16, Math.max(8, Number(body.limit) || 12)));
    if (!pages.length) return NextResponse.json({ evidence: [], searched: 0 });

    const compactPages = pages.map((page) => ({ pageid: page.pageid, title: page.title, text: page.extract!.slice(0, 3200) }));
    const modelResponse = await fetch(deepSeekEndpoint, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: process.env.DEEPSEEK_MODEL ?? "deepseek-chat",
        temperature: 0,
        max_tokens: 2600,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: [
            "Extract source-grounded architectural precedent evidence from supplied Wikipedia page text for the user query.",
            "Return at most one proposition per page. Strategy is a concrete architectural operation; intention is the design purpose explicitly supported by the quote.",
            "quote MUST be copied verbatim and contiguously from the supplied page text. Never use general knowledge or infer an unsupported intention.",
            "Skip pages without a useful supported architectural proposition. Return JSON only: {items:[{pageid:number,strategy:string,intention:string,quote:string}]}",
          ].join(" ") },
          { role: "user", content: JSON.stringify({ query: searchText, pages: compactPages }) },
        ],
      }),
      signal: AbortSignal.timeout(35_000),
    });
    if (!modelResponse.ok) throw new Error(`DeepSeek returned ${modelResponse.status}`);
    const payload = await modelResponse.json();
    const parsed = JSON.parse(payload.choices?.[0]?.message?.content ?? "{}");
    const extracted = Array.isArray(parsed.items) ? parsed.items : [];
    const byId = new Map(pages.map((page) => [Number(page.pageid), page]));
    const capturedAt = new Date().toISOString();
    const evidence = extracted.flatMap((entry: { pageid?: unknown; strategy?: unknown; intention?: unknown; quote?: unknown }, index: number) => {
      const page = byId.get(Number(entry.pageid));
      const strategy = String(entry.strategy ?? "").trim();
      const intention = String(entry.intention ?? "").trim();
      const quote = String(entry.quote ?? "").trim();
      if (!page?.extract || !strategy || !intention || !quote || !normalise(page.extract).includes(normalise(quote))) return [];
      const imageUrl = page.thumbnail?.source || page.original?.source || "";
      return [{
        id: `WEB_${page.pageid}_${index}`,
        projectId: `WEB_${page.pageid}`,
        project: page.title,
        family: "Online precedent",
        region: "",
        year: "",
        strategy,
        target: "",
        intention,
        condition: "",
        quote,
        sourceUrl: page.fullurl || `https://en.wikipedia.org/?curid=${page.pageid}`,
        imageUrl,
        imageUrls: imageUrl ? [imageUrl] : [],
        imageDescriptionUrl: page.fullurl || "",
        imageLicense: "See source page",
        imageArtist: "",
        fullText: page.extract,
        sourceKind: "web",
        capturedAt,
        verificationStatus: "machine_verified",
      }];
    });
    return NextResponse.json({ evidence, searched: pages.length, verified: evidence.length });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Web search failed", evidence: [] }, { status: 502 });
  }
}
