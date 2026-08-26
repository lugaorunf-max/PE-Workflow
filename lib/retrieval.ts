import type { CorpusItem, Evidence, ExploreQuery } from "./types";

const stopWords = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "can", "for", "from",
  "how", "in", "into", "is", "of", "on", "or", "the", "their", "through",
  "to", "what", "which", "while", "with", "建筑", "如何", "可以", "一个", "什么",
]);

const synonyms: Record<string, string[]> = {
  open: ["public", "access", "permeable", "porous", "continuity"],
  public: ["civic", "community", "shared", "access", "gather"],
  ground: ["ground-floor", "plaza", "street", "pedestrian", "podium", "pilotis"],
  elevated: ["raised", "lift", "pilotis", "suspend", "stilt"],
  raised: ["elevated", "lift", "pilotis", "stilt"],
  flood: ["water", "resilien", "raised", "elevated", "drain"],
  climate: ["shade", "ventilat", "thermal", "rain", "sun"],
  ventilat: ["air", "airflow", "breeze", "porous", "open"],
  light: ["daylight", "illuminat", "window", "skylight"],
  community: ["public", "civic", "social", "gather"],
  circulat: ["route", "movement", "passage", "corridor", "access"],
  material: ["timber", "wood", "brick", "stone", "concrete", "steel", "glass"],
  waterfront: ["water", "river", "harbour", "shore", "coast"],
  indoor: ["interior", "inside"],
  outdoor: ["exterior", "outside", "landscape", "terrace", "courtyard"],
};

const phraseAliases: Array<[RegExp, string]> = [
  [/底层架空|首层架空/g, " raised ground floor pilotis "],
  [/首层开放|底层开放/g, " open public ground floor "],
  [/公共空间/g, " public civic space "],
  [/社区活动|公共活动/g, " community public activity "],
  [/自然通风/g, " natural ventilation airflow "],
  [/遮阳|遮阴/g, " solar shading shade "],
  [/防洪|洪水/g, " flood resilience raised "],
  [/室内外/g, " indoor outdoor transition "],
  [/滨水/g, " waterfront river landscape "],
  [/流线|交通组织/g, " circulation movement route "],
  [/采光|日照/g, " daylight illumination sun "],
  [/庭院/g, " courtyard open space "],
  [/半室外/g, " semi outdoor sheltered transition "],
];

export const stemToken = (token: string) => {
  if (token.length <= 4 || /[^a-z-]/.test(token)) return token;
  if (token === "pilotis") return token;
  if (/(sed|zed|ced)$/.test(token)) return token.slice(0, -1);
  return token
    .replace(/(ization|isation)$/, "ize")
    .replace(/(ation|ition|tion|ment|ness)$/, "")
    .replace(/(ingly|edly|ing|ed)$/, "")
    .replace(/(ies)$/, "y")
    .replace(/(es|s)$/, "");
};

export const tokenize = (value: string) =>
  phraseAliases
    .reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), value.toLowerCase())
    .replace(/[^\p{L}\p{N}-]+/gu, " ")
    .split(/\s+/)
    .filter((token) => token.length > 1 && !stopWords.has(token))
    .map(stemToken);

const aliasesFor = (token: string) =>
  Object.entries(synonyms).find(([key]) => stemToken(key) === token)?.[1] ?? [];

const fieldTokens = (item: CorpusItem) => ({
  intention: tokenize(item.intention),
  strategy: tokenize(item.strategy),
  target: tokenize(item.target),
  condition: tokenize(item.condition),
  quote: tokenize(item.quote),
  project: tokenize(item.project),
});

export const scoreCorpusItem = (item: CorpusItem, query: string, rarity = new Map<string, number>()) => {
  const baseTokens = tokenize(query);
  const queryTokens = new Set(baseTokens.flatMap((token) => [token, ...aliasesFor(token).map(stemToken)]));
  const itemTokens = fieldTokens(item);
  const fields = [
    [itemTokens.intention, 4.4],
    [itemTokens.strategy, 3.2],
    [itemTokens.target, 2.1],
    [itemTokens.condition, 1.8],
    [itemTokens.quote, 0.55],
    [itemTokens.project, 0.45],
  ] as const;

  let score = 0;
  let matchedBaseTokens = 0;
  fields.forEach(([field, weight]) => {
    const tokens = new Set(field);
    queryTokens.forEach((token) => {
      if (tokens.has(token)) score += weight * (rarity.get(token) ?? 1);
    });
  });

  const allTokens = new Set(Object.values(itemTokens).flat());
  baseTokens.forEach((token) => {
    if (allTokens.has(token) || aliasesFor(token).some((alias) => allTokens.has(stemToken(alias)))) matchedBaseTokens += 1;
  });
  score += matchedBaseTokens * 1.6;
  if (baseTokens.length > 1 && matchedBaseTokens === baseTokens.length) score += 6;
  const normalizedQuery = baseTokens.join(" ");
  if (normalizedQuery && tokenize(item.intention).join(" ").includes(normalizedQuery)) score += 8;
  return score;
};

const jaccard = (left: string[], right: string[]) => {
  const a = new Set(left);
  const b = new Set(right);
  const intersection = [...a].filter((token) => b.has(token)).length;
  const union = new Set([...a, ...b]).size;
  return union ? intersection / union : 0;
};

const stableHash = (value: string) => {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

export const BATCH_SIZE = 8;
export const evidenceSource = (item: Evidence) => item.sourceKind ?? "local";

export const visibleEvidenceForQuery = (query: ExploreQuery) => {
  const available = query.evidence.filter((item) => !item.rejected);
  if (query.savedView) return available.filter((item) => item.saved || item.annotations?.length);
  const source = query.sourceMode ?? "local";
  const sourceItems = available.filter((item) => evidenceSource(item) === source);
  if (!query.visibleEvidenceIds?.length) return sourceItems.slice(0, BATCH_SIZE);
  const visible = new Set(query.visibleEvidenceIds);
  return sourceItems.filter((item) => visible.has(item.id));
};

export const searchCorpus = (corpus: CorpusItem[], query: string, limit = 32): Evidence[] => {
  const queryTokens = new Set(tokenize(query).flatMap((token) => [token, ...aliasesFor(token).map(stemToken)]));
  const documentFrequency = new Map<string, number>();
  corpus.forEach((item) => {
    const tokens = new Set(Object.values(fieldTokens(item)).flat());
    queryTokens.forEach((token) => {
      if (tokens.has(token)) documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1);
    });
  });
  const rarity = new Map<string, number>();
  queryTokens.forEach((token) => {
    const frequency = documentFrequency.get(token) ?? 0;
    rarity.set(token, 1 + Math.log((corpus.length + 1) / (frequency + 1)) * 0.35);
  });

  const scored = corpus
    .map((item) => ({ item, score: scoreCorpusItem(item, query, rarity) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || stableHash(`${query}:${a.item.id}`) - stableHash(`${query}:${b.item.id}`));

  const seenProjects = new Set<string>();
  const selectedStrategies: string[][] = [];
  const selectedFamilies = new Map<string, number>();
  const results: Evidence[] = [];
  const candidates = scored.slice(0, Math.max(120, limit * 12));
  while (results.length < limit) {
    const available = candidates.filter((entry) => !seenProjects.has(entry.item.projectId));
    if (!available.length) break;
    const maxScore = Math.max(...available.map((entry) => entry.score), 1);
    const next = available
      .map((entry) => {
        const strategy = tokenize(entry.item.strategy);
        const similarity = selectedStrategies.length
          ? Math.max(...selectedStrategies.map((tokens) => jaccard(tokens, strategy)))
          : 0;
        const familyRepeats = selectedFamilies.get(entry.item.family) ?? 0;
        return { ...entry, strategy, rerankScore: entry.score / maxScore - similarity * 0.28 - familyRepeats * 0.05 };
      })
      .sort((a, b) => b.rerankScore - a.rerankScore || b.score - a.score)[0];
    if (!next) break;
    seenProjects.add(next.item.projectId);
    selectedStrategies.push(next.strategy);
    selectedFamilies.set(next.item.family, (selectedFamilies.get(next.item.family) ?? 0) + 1);
    results.push(next.item);
  }
  return results;
};
