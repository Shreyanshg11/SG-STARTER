import * as fs from "node:fs";
import * as path from "node:path";
import type { ProjectContext } from "../../shared/types";
import { assertNoSymlinkWithin } from "../utils/safeFs";

const MAX_READ_BYTES = 2 * 1024 * 1024;

/**
 * Reads just enough of a project folder to let every detector make its decision,
 * without each detector re-reading package.json / requirements.txt independently.
 * The folder is untrusted: files reached through symlinks are never read, and reads are size-capped.
 */
export function buildProjectContext(projectPath: string): ProjectContext {
  const root = path.resolve(projectPath);

  const readText = (relPath: string): string | null => {
    const abs = path.resolve(root, relPath);
    const rel = path.relative(root, abs);
    if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) return null;
    try {
      assertNoSymlinkWithin(root, abs);
      const st = fs.statSync(abs);
      if (!st.isFile() || st.size > MAX_READ_BYTES) return null;
      return fs.readFileSync(abs, "utf-8");
    } catch {
      return null;
    }
  };

  const packageText = readText("package.json");
  let packageJson: Record<string, unknown> | null = null;
  if (packageText) {
    try {
      const parsed = JSON.parse(packageText);
      packageJson = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
    } catch {
      packageJson = null;
    }
  }

  return {
    path: projectPath,
    entries: safeReadDir(projectPath),
    packageJson,
    pyprojectToml: readText("pyproject.toml"),
    requirementsTxt: readText("requirements.txt"),
    pipfile: readText("Pipfile"),
    readText,
  };
}

function safeReadDir(dirPath: string): string[] {
  try {
    return fs.readdirSync(dirPath);
  } catch {
    return [];
  }
}

/** Case-insensitive check for whether any entry matches a glob-like prefix (e.g. "vite.config"). */
export function hasEntryStartingWith(ctx: ProjectContext, prefix: string): boolean {
  const lower = prefix.toLowerCase();
  return ctx.entries.some((e) => e.toLowerCase().startsWith(lower));
}

export function firstEntryStartingWith(ctx: ProjectContext, prefix: string): string | null {
  const lower = prefix.toLowerCase();
  return ctx.entries.find((e) => e.toLowerCase().startsWith(lower)) ?? null;
}

export function hasEntry(ctx: ProjectContext, name: string): boolean {
  const lower = name.toLowerCase();
  return ctx.entries.some((e) => e.toLowerCase() === lower);
}

const DEP_FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];

export function depVersion(ctx: ProjectContext, pkgName: string): string | null {
  for (const field of DEP_FIELDS) {
    const deps = ctx.packageJson?.[field];
    if (deps && typeof deps === "object" && pkgName in (deps as object)) return String((deps as Record<string, unknown>)[pkgName]);
  }
  return null;
}

export function dependsOn(ctx: ProjectContext, pkgName: string): boolean {
  return depVersion(ctx, pkgName) !== null;
}
