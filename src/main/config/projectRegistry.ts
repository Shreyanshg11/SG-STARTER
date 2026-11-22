import type { GlobalConfig, ProjectRegistryEntry } from "../../shared/types";
import { globalConfigPath } from "./paths";
import { normalizeProjectKey } from "../utils/pathKey";
import { readJsonFile, writeJsonFile } from "./jsonFile";

const emptyConfig = (): GlobalConfig => ({ projects: [] });

export function readGlobalConfig(): GlobalConfig {
  return readJsonFile<GlobalConfig>(globalConfigPath(), emptyConfig(), (v) => !!v && typeof v === "object" && Array.isArray((v as GlobalConfig).projects));
}

export function writeGlobalConfig(config: GlobalConfig): void {
  writeJsonFile(globalConfigPath(), config);
}

export function listRegisteredProjects(): ProjectRegistryEntry[] {
  return readGlobalConfig().projects;
}

/** What the window may be given: display fields are always strings, so one odd registry entry (older or hand-edited data) can never crash rendering. The stored file is not changed. */
export function sanitizeEntryForDisplay(p: ProjectRegistryEntry): ProjectRegistryEntry {
  const str = (v: unknown, fallback: string): string => (typeof v === "string" && v ? v : fallback);
  const projectPath = str(p.projectPath, "");
  return {
    ...p,
    projectPath,
    projectName: str(p.projectName, projectPath.split(/[\\/]/).filter(Boolean).pop() ?? "Unnamed project"),
    frameworkId: str(p.frameworkId, "unknown"),
    displayName: str(p.displayName, "Unknown framework"),
    pinned: p.pinned === true,
  };
}

export function findRegistryEntryByPath(projectPath: string): ProjectRegistryEntry | null {
  return readGlobalConfig().projects.find((p) => p.projectPath === projectPath) ?? null;
}

/** Adds a new project, or updates fields on an existing one (matched by projectId). */
export function upsertRegistryEntry(entry: ProjectRegistryEntry): void {
  const config = readGlobalConfig();
  // One entry per folder: a different id registered for the same canonical folder is stale and replaced.
  const key = normalizeProjectKey(entry.projectPath);
  config.projects = config.projects.filter((p) => p.projectId === entry.projectId || normalizeProjectKey(p.projectPath) !== key);
  const index = config.projects.findIndex((p) => p.projectId === entry.projectId);
  if (index >= 0) {
    config.projects[index] = entry;
  } else {
    config.projects.push(entry);
  }
  writeGlobalConfig(config);
}

export function setPinned(projectId: string, pinned: boolean): ProjectRegistryEntry | null {
  const config = readGlobalConfig();
  const entry = config.projects.find((p) => p.projectId === projectId);
  if (!entry) return null;
  entry.pinned = pinned;
  writeGlobalConfig(config);
  return entry;
}

export function recordRun(projectId: string): void {
  const config = readGlobalConfig();
  const entry = config.projects.find((p) => p.projectId === projectId);
  if (!entry) return;
  entry.lastRunAt = new Date().toISOString();
  writeGlobalConfig(config);
}

export function removeRegistryEntry(projectId: string): void {
  const config = readGlobalConfig();
  config.projects = config.projects.filter((p) => p.projectId !== projectId);
  writeGlobalConfig(config);
}
