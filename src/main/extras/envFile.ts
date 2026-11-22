import * as fs from "node:fs";
import * as path from "node:path";
import type { EnvFileData } from "../../shared/types";
import { canonicalPath, isInside } from "../utils/pathKey";
import { assertNoSymlinkWithin } from "../utils/safeFs";

const SKIP_DIRS = new Set(["node_modules", ".git", ".venv", "venv", "dist", "build", "__pycache__", ".sgstarter", ".next"]);
const EXAMPLE_NAMES = [".env.example", ".env.sample", ".env.template"];

export function parseEnvKeys(text: string): string[] {
  const keys: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    if (m) keys.push(m[1]);
  }
  return keys;
}

function resolveDir(projectPath: string, dir: string): string {
  const root = path.resolve(projectPath);
  const abs = path.resolve(root, dir || ".");
  if (!isInside(root, abs) || !isInside(canonicalPath(root), canonicalPath(abs))) throw new Error("Folder is outside the project.");
  assertNoSymlinkWithin(root, abs);
  return abs;
}

function readOrNull(projectPath: string, file: string): string | null {
  assertNoSymlinkWithin(projectPath, file); // .env -> ~/.ssh/id_rsa must never be displayed
  try {
    return fs.readFileSync(file, "utf-8");
  } catch {
    return null;
  }
}

/** "." plus every first-level subfolder that has a .env or an example file. */
export function listEnvTargets(projectPath: string): string[] {
  const hasEnv = (d: string) => [".env", ...EXAMPLE_NAMES].some((n) => fs.existsSync(path.join(d, n)));
  const targets: string[] = [];
  if (hasEnv(projectPath)) targets.push(".");
  try {
    for (const e of fs.readdirSync(projectPath, { withFileTypes: true })) {
      if (e.isDirectory() && !SKIP_DIRS.has(e.name) && hasEnv(path.join(projectPath, e.name))) targets.push(e.name);
    }
  } catch {
    /* unreadable project folder */
  }
  return targets.length ? targets : ["."];
}

export function readEnv(projectPath: string, dir: string): EnvFileData {
  const abs = resolveDir(projectPath, dir);
  const content = readOrNull(projectPath, path.join(abs, ".env"));
  let exampleText: string | null = null;
  for (const n of EXAMPLE_NAMES) {
    exampleText = readOrNull(projectPath, path.join(abs, n));
    if (exampleText !== null) break;
  }
  const have = new Set(parseEnvKeys(content ?? ""));
  const missingKeys = exampleText === null ? [] : parseEnvKeys(exampleText).filter((k) => !have.has(k));
  return { dir, exists: content !== null, content: content ?? "", missingKeys, hasExample: exampleText !== null };
}

export function writeEnv(projectPath: string, dir: string, content: string): void {
  const file = path.join(resolveDir(projectPath, dir), ".env");
  assertNoSymlinkWithin(projectPath, file); // .env -> some important file must never be overwritten
  fs.writeFileSync(file, content, "utf-8");
}
