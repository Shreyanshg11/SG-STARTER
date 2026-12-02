import * as path from "node:path";
import type { ProjectConfig } from "../../shared/types";
import { canonicalPath, isInside } from "../utils/pathKey";

interface Registered {
  projectId: string;
  projectPath: string;
  projectName: string;
}

/**
 * Registered projects whose folder contains `projectPath` (inside) or sits inside it (contains).
 * Used so adding "frontend/" after registering the repo that already runs it does not create a second project.
 */
export function findOverlap<T extends Registered>(projectPath: string, entries: T[]): { inside: T | null; contains: T[] } {
  const real = canonicalPath(projectPath);
  const inside = entries
    .map((e) => ({ e, r: canonicalPath(e.projectPath) }))
    .filter(({ r }) => r !== real && isInside(r, real))
    .sort((a, b) => b.r.length - a.r.length)[0]?.e ?? null;
  const contains = entries.filter((e) => {
    const r = canonicalPath(e.projectPath);
    return r !== real && isInside(real, r);
  });
  return { inside, contains };
}

/** True if one of the project's own commands already runs inside `folder`. A project that merely lives in a parent folder does not cover it. */
export function coversFolder(parent: Pick<ProjectConfig, "projectPath" | "startCommands" | "installSteps">, folder: string): boolean {
  const target = canonicalPath(folder);
  return [...parent.startCommands, ...parent.installSteps].some((c) => {
    const cwd = canonicalPath(path.resolve(parent.projectPath, c.cwd ?? "."));
    return cwd !== canonicalPath(parent.projectPath) && isInside(target, cwd);
  });
}

/**
 * The registered project that already runs `projectPath`, if there is one: its config is read from ITS folder (never from
 * a path stored in a file), must be valid, and must actually cover the folder. Null means "register this folder normally".
 */
export function parentCovering(
  inside: Registered | null | undefined,
  projectPath: string,
  readConfig: (projectPath: string) => ProjectConfig | null,
  shapeProblem: (raw: unknown) => string | null,
): ProjectConfig | null {
  if (!inside) return null;
  const raw = readConfig(inside.projectPath);
  if (!raw || shapeProblem(raw)) return null;
  const parent = { ...raw, projectPath: inside.projectPath };
  return coversFolder(parent, projectPath) ? parent : null;
}
