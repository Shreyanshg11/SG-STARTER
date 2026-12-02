import * as fs from "node:fs";
import * as path from "node:path";

/** realpath of the deepest existing ancestor + the not-yet-existing remainder (so symlinked parents are resolved too). */
export function canonicalPath(p: string): string {
  let current = path.resolve(p);
  const rest: string[] = [];
  for (;;) {
    try {
      return path.join(fs.realpathSync.native(current), ...rest.reverse());
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return path.resolve(p);
      rest.push(path.basename(current));
      current = parent;
    }
  }
}

/** Stable identity key for a folder: symlinks resolved, case-insensitive on Windows. */
export function normalizeProjectKey(p: string, platform: NodeJS.Platform = process.platform): string {
  const c = canonicalPath(p);
  return platform === "win32" ? c.toLowerCase() : c;
}

export function isInside(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel === "" || (rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel));
}

/** Resolves `rel` against the project and throws unless the REAL location (symlinks followed) is inside the project. */
export function resolveInsideProject(projectPath: string, rel: string): string {
  const root = canonicalPath(projectPath);
  const real = canonicalPath(path.resolve(root, rel));
  if (!isInside(root, real)) throw new Error(`Path escapes the project folder: ${rel}`);
  return real;
}
