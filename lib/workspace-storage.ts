import type { PersistedUiState, PersistedWorkspaceState } from "./types";

export const WORKSPACE_STORAGE_KEY = "precedent-studio-state-v4";
export const UI_STORAGE_KEY = "precedent-studio-ui-v3";

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const readJsonState = <T>(storage: StorageLike, key: string): T | null => {
  const raw = storage.getItem(key);
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed as T : null;
  } catch {
    return null;
  }
};

export const writeJsonState = <T>(storage: StorageLike, key: string, value: T) => {
  storage.setItem(key, JSON.stringify(value));
};

export const readWorkspaceState = (storage: StorageLike) =>
  readJsonState<Partial<PersistedWorkspaceState>>(storage, WORKSPACE_STORAGE_KEY);

export const writeWorkspaceState = (storage: StorageLike, state: PersistedWorkspaceState) =>
  writeJsonState(storage, WORKSPACE_STORAGE_KEY, state);

export const readUiState = (storage: StorageLike) =>
  readJsonState<Partial<PersistedUiState>>(storage, UI_STORAGE_KEY);

export const writeUiState = (storage: StorageLike, state: PersistedUiState) =>
  writeJsonState(storage, UI_STORAGE_KEY, state);
