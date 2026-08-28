export type CorpusItem = {
  id: string;
  projectId: string;
  project: string;
  family: string;
  region: string;
  year: string;
  strategy: string;
  target: string;
  intention: string;
  condition: string;
  quote: string;
  sourceUrl: string;
  imageUrl: string;
  imageDescriptionUrl: string;
  imageLicense: string;
  imageArtist: string;
};

export type EvidenceAnnotation = {
  id: string;
  evidenceId: string;
  type: "case" | "source_span";
  note: string;
  selectedQuote?: string;
  prefix?: string;
  suffix?: string;
  start?: number;
  end?: number;
  createdAt: number;
};

export type Evidence = CorpusItem & {
  sourceKind?: "local" | "web";
  sourceProvider?: "ArchDaily" | "gooood" | "Wikipedia" | "Web";
  capturedAt?: string;
  verificationStatus?: "curated" | "machine_verified";
  relevance?: number;
  matchedDimensions?: string[];
  fullText?: string;
  imageUrls?: string[];
  saved?: boolean;
  rejected?: boolean;
  strategyZh?: string;
  intentionZh?: string;
  annotations?: EvidenceAnnotation[];
  annotationDisplay?: "all" | "latest";
};

export type QueryStatus = "idle" | "running" | "complete";

export type ExploreQuery = {
  id: string;
  text: string;
  lastRunText?: string;
  retrievalTextEn?: string;
  status: QueryStatus;
  evidence: Evidence[];
  showAll?: boolean;
  sourceMode?: "local" | "web";
  visibleEvidenceIds?: string[];
  seenEvidenceIds?: string[];
  savedView?: boolean;
};

export type Topic = {
  id: string;
  name: string;
  expanded: boolean;
  queries: ExploreQuery[];
  fresh?: boolean;
};

export type Proposal = {
  id: string;
  kind: "query" | "topic";
  title: string;
  topicId?: string;
  queryId?: string;
  reason?: string;
  source: "chat" | "evidence";
  relation?: "refinement" | "new_direction";
};

export type EvidenceCitation = {
  id: string;
  topicId: string;
  queryId: string;
  evidenceId: string;
  project: string;
  strategy: string;
  intention: string;
  quote: string;
  sourceUrl: string;
  selectedQuote?: string;
  documentId: string;
};

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  fresh?: boolean;
  commandBundleId?: string;
  citations?: EvidenceCitation[];
};

export type ProjectDetail = {
  projectId: string;
  project: string;
  fullText: string;
  images: Array<{
    url: string;
    descriptionUrl?: string;
    description?: string;
    license?: string;
    artist?: string;
  }>;
};

export type EvidenceDetailSelection = { topicId: string; queryId: string; evidenceId: string };

export type EvidenceDocument = {
  documentId: string;
  snapshotVersion: string;
  evidenceId: string;
  projectId: string;
  project: string;
  topicId: string;
  topic: string;
  queryId: string;
  query: string;
  strategy: string;
  intention: string;
  quote: string;
  sourceUrl: string;
  sourceKind: "local" | "web";
  capturedAt?: string;
  fullText: string;
  images: Array<{ url: string; description?: string; license?: string; artist?: string }>;
  annotations: EvidenceAnnotation[];
};

export type ProjectState = { title: string; brief: string; summary: string };
export type Decision = { id: string; type: string; detail: string; createdAt: number };

export type WorkspaceOperation = {
  type: "add_topic" | "add_query" | "rename_topic" | "edit_query" | "archive_topic" | "archive_query" | "propose_topic" | "propose_query";
  title?: string;
  targetTopicId?: string;
  targetTopicName?: string;
  targetQueryId?: string;
  reason?: string;
};

export type CommandBundleOperation = WorkspaceOperation & {
  id: string;
  selected: boolean;
};

export type CommandBundle = {
  id: string;
  status: "pending" | "applied" | "cancelled";
  operations: CommandBundleOperation[];
};

export type ExplorationReport = {
  coreFindings: string[];
  directions: Array<{
    topic: string;
    currentQuestions: string[];
    insight: string;
    nextStep: string;
  }>;
  keyPrecedents: Array<{
    evidenceId: string;
    project: string;
    strategy: string;
    intention: string;
  }>;
};

export type PersistedWorkspaceState = {
  project: ProjectState | null;
  topics: Topic[];
  archivedTopics: Topic[];
  proposals: Proposal[];
  dismissedSuggestions: string[];
  decisions: Decision[];
  messages: ChatMessage[];
  commandBundles: CommandBundle[];
};

export type PersistedUiState = {
  workspacePercent: number;
  expandedQueries: Record<string, boolean>;
  queryCanvasHeights: Record<string, number>;
};
