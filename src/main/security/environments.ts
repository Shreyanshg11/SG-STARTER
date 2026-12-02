import * as fs from "node:fs";
import * as path from "node:path";
import type { ProjectConfig } from "../../shared/types";
import { canonicalPath, isInside } from "../utils/pathKey";

type Runnable = Pick<ProjectConfig, "projectPath" | "startCommands" | "installSteps">;
const ENV_NAMES = ["node_modules", ".venv", "venv", "vendor"];

export interface EnvironmentInfo {
  /** Folder relative to the project root, with "/" separators, e.g. "frontend/node_modules". */
  path: string;
  symlink: boolean;
}

/**
 * Dependency/virtual environments that currently exist where this project's commands run
 * (project root plus every command working folder). They contain executable code that SG Starter
 * did not necessarily create, so the user must acknowledge them before commands that use them run.
 */
export function findEnvironments(config: Runnable): EnvironmentInfo[] {
  const root = canonicalPath(config.projectPath);
  const dirs = new Set<string>([root]);
  for (const c of [...config.installSteps, ...config.startCommands]) {
    const abs = canonicalPath(path.resolve(root, c.cwd ?? "."));
    if (isInside(root, abs)) dirs.add(abs);
  }
  const found = new Map<string, EnvironmentInfo>();
  for (const dir of dirs) {
    for (const name of ENV_NAMES) {
      const full = path.join(dir, name);
      try {
        const st = fs.lstatSync(full);
        if (st.isSymbolicLink() || st.isDirectory()) {
          const rel = path.relative(root, full).split(path.sep).join("/");
          found.set(rel, { path: rel, symlink: st.isSymbolicLink() });
        }
      } catch {
        /* not present */
      }
    }
  }
  return [...found.values()].sort((a, b) => a.path.localeCompare(b.path));
}
