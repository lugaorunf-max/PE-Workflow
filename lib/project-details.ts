import type { ProjectDetail } from "./types";

const projectDetailCache = new Map<string, ProjectDetail>();

export const peekProjectDetail = (projectId: string) =>
  projectDetailCache.get(projectId);

export const loadProjectDetail = async (projectId: string) => {
  const cached = peekProjectDetail(projectId);
  if (cached) return cached;

  const response = await fetch(`/data/projects/${projectId}.json`);
  if (!response.ok) throw new Error("Project detail unavailable");

  const detail = await response.json() as ProjectDetail;
  projectDetailCache.set(projectId, detail);
  return detail;
};
