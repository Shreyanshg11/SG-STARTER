import { listRegisteredProjects } from "../config/projectRegistry";
import { normalizeProjectKey } from "../utils/pathKey";

export { normalizeProjectKey, resolveInsideProject } from "../utils/pathKey";

/**
 * IPC guard: renderer-supplied project paths must resolve (symlinks followed) to a folder the user registered
 * through SG Starter. Returns the registered path, or throws. Sub-folders are not accepted here: callers that
 * need one use resolveInsideProject().
 */
export function assertRegisteredProject(projectPath: unknown): string {
  if (typeof projectPath !== "string" || projectPath.length === 0 || projectPath.includes("\0")) {
    throw new Error("Invalid project path.");
  }
  const key = normalizeProjectKey(projectPath);
  const entry = listRegisteredProjects().find((p) => normalizeProjectKey(p.projectPath) === key);
  if (!entry) throw new Error("This folder is not a registered SG Starter project.");
  return entry.projectPath;
}
