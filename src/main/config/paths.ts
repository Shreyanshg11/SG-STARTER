import * as os from "node:os";
import * as path from "node:path";

/** Global app data directory: ~/.sgstarter (recents, pinned, cross-project settings). */
export function globalConfigDir(): string {
  return path.join(os.homedir(), ".sgstarter");
}

export function globalConfigPath(): string {
  return path.join(globalConfigDir(), "global-config.json");
}

/** Per-project data directory, created on first run: <project>/.sgstarter */
export function projectSgStarterDir(projectPath: string): string {
  return path.join(projectPath, ".sgstarter");
}

export function projectConfigPath(projectPath: string): string {
  return path.join(projectSgStarterDir(projectPath), "config.json");
}

export function projectHistoryPath(projectPath: string): string {
  return path.join(projectSgStarterDir(projectPath), "history.json");
}

export function projectLogsDir(projectPath: string): string {
  return path.join(projectSgStarterDir(projectPath), "logs");
}
