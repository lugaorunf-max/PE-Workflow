import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const siteRoot = path.resolve(scriptDir, "..");
const llmRoot = path.resolve(siteRoot, "..");
const dataRoot = process.env.PRECEDENT_DATA_ROOT
  ? path.resolve(process.env.PRECEDENT_DATA_ROOT)
  : path.join(llmRoot, "data");

const propositionsPath = path.join(
  dataRoot,
  "processed",
  "wikipedia_broad_proposition_200_v1",
  "propositions.jsonl",
);
const projectsPath = path.join(
  dataRoot,
  "processed",
  "wikipedia_broad_proposition_200_v1",
  "projects.jsonl",
);
const imageRecordsPath = path.join(
  dataRoot,
  "raw",
  "wikipedia_precedent_images_200_v1",
  "download_records.jsonl",
);
const allImageRecordsPath = path.join(
  dataRoot,
  "raw",
  "wikipedia_precedent_all_images_200_v1",
  "download_records.jsonl",
);
const projectTextRoot = path.join(
  dataRoot,
  "raw",
  "wikipedia_precedent_text_1900plus_v1",
);

const readJsonl = async (filePath) =>
  (await readFile(filePath, "utf8"))
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line));

const requiredSources = [
  propositionsPath,
  projectsPath,
  imageRecordsPath,
  allImageRecordsPath,
  projectTextRoot,
];

try {
  await Promise.all(requiredSources.map((source) => access(source)));
} catch {
  console.error([
    "Corpus rebuild is a maintainer-only task and requires the external source dataset.",
    `Expected data root: ${dataRoot}`,
    "Normal development and deployment use the generated corpus already committed under public/data.",
    "Maintainers may set PRECEDENT_DATA_ROOT to the directory containing processed/ and raw/.",
  ].join("\n"));
  process.exitCode = 1;
  throw new Error("External precedent source data is unavailable");
}

const [propositions, projects, imageRecords, allImageRecords] = await Promise.all([
  readJsonl(propositionsPath),
  readJsonl(projectsPath),
  readJsonl(imageRecordsPath),
  readJsonl(allImageRecordsPath),
]);

const projectById = new Map(projects.map((item) => [item.project_id, item]));
const imageById = new Map(imageRecords.map((item) => [item.project_id, item]));
const imagesByProject = new Map();
for (const item of allImageRecords) {
  if (item.status !== "SUCCESS") continue;
  const list = imagesByProject.get(item.project_id) ?? [];
  const url = item.download_url ?? item.original_url ?? "";
  if (url && !list.some((entry) => entry.url === url)) {
    list.push({
      url,
      descriptionUrl: item.description_url ?? "",
      description: item.description ?? "",
      license: item.license ?? "",
      artist: item.artist ?? "",
    });
  }
  imagesByProject.set(item.project_id, list);
}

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
const projectDetailDir = path.join(outputDir, "projects");
await mkdir(projectDetailDir, { recursive: true });

await Promise.all(projects.map(async (project) => {
  let fullText = "";
  try {
    fullText = await readFile(
      path.join(projectTextRoot, project.project_id, "description.txt"),
      "utf8",
    );
  } catch {
    // A project without downloaded prose can still expose its structured proposition.
  }
  await writeFile(
    path.join(projectDetailDir, `${project.project_id}.json`),
    `${JSON.stringify({
      projectId: project.project_id,
      project: project.project_name,
      fullText,
      images: (imagesByProject.get(project.project_id) ?? []).slice(0, 24),
    })}\n`,
    "utf8",
  );
}));

await writeFile(
  path.join(outputDir, "corpus.json"),
  `${JSON.stringify({ generatedAt: new Date().toISOString(), count: corpus.length, corpus })}\n`,
  "utf8",
);

console.log(`Wrote ${corpus.length} propositions and ${projects.length} project detail files.`);
