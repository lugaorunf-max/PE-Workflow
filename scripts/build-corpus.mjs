import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const siteRoot = path.resolve(scriptDir, "..");
const llmRoot = path.resolve(siteRoot, "..");

const propositionsPath = path.join(
  llmRoot,
  "data",
  "processed",
  "wikipedia_broad_proposition_200_v1",
  "propositions.jsonl",
);
const projectsPath = path.join(
  llmRoot,
  "data",
  "processed",
  "wikipedia_broad_proposition_200_v1",
  "projects.jsonl",
);
const imageRecordsPath = path.join(
  llmRoot,
  "data",
  "raw",
  "wikipedia_precedent_images_200_v1",
  "download_records.jsonl",
);

const readJsonl = async (filePath) =>
  (await readFile(filePath, "utf8"))
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line));

const [propositions, projects, imageRecords] = await Promise.all([
  readJsonl(propositionsPath),
  readJsonl(projectsPath),
  readJsonl(imageRecordsPath),
]);

const projectById = new Map(projects.map((item) => [item.project_id, item]));
const imageById = new Map(imageRecords.map((item) => [item.project_id, item]));

const corpus = propositions.map((item) => {
  const project = projectById.get(item.project_id) ?? {};
  const image = imageById.get(item.project_id) ?? {};

  return {
    id: item.proposition_id,
    projectId: item.project_id,
    project: item.project_name,
    family: project.primary_family ?? "",
    region: project.macro_region ?? "",
    year: project.primary_year ?? "",
    strategy: item.strategy ?? "",
    target: item.target ?? "",
    intention: item.goal ?? "",
    condition: item.condition ?? "",
    quote: item.source_quote ?? "",
    sourceUrl: item.source_url ?? project.source_url ?? "",
    imageUrl: image.download_url ?? image.original_url ?? "",
    imageDescriptionUrl: image.description_url ?? "",
    imageLicense: image.license ?? "",
    imageArtist: image.artist ?? "",
  };
});

const outputDir = path.join(siteRoot, "public", "data");
await mkdir(outputDir, { recursive: true });
await writeFile(
  path.join(outputDir, "corpus.json"),
  `${JSON.stringify({ generatedAt: new Date().toISOString(), count: corpus.length, corpus })}\n`,
  "utf8",
);

console.log(`Wrote ${corpus.length} propositions from ${projects.length} projects.`);
