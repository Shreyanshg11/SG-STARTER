import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { assertNoSymlinkWithin } from "../utils/safeFs";

export interface Requirement {
  name: string;
  pinned: string | null;
}
export type DepState = "ok" | "no-venv" | "missing" | "mismatch" | "unverifiable";
export interface DepCheck {
  state: DepState;
  missing: string[];
  mismatched: string[];
}
export type InstalledMap = Record<string, string>;

const BASELINE = new Set(["pip", "setuptools", "wheel", "pkg-resources", "distribute"]);

export const normalizeDistName = (n: string): string => n.toLowerCase().replace(/[-_.]+/g, "-");

export function venvPython(venvDir: string, platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" ? path.win32.join(venvDir, "Scripts", "python.exe") : path.posix.join(venvDir, "bin", "python");
}

const looseVersion = (v: string): string => v.replace(/(\.0+)+$/, "");

/** Parses requirements.txt (following `-r` includes). Skips options, URLs, editable installs and marker-conditional lines. */
export interface RequirementSpec extends Requirement {
  /** raw version specifier text, e.g. ">=1.2,<2" */
  spec: string;
}

export function scanRequirements(dir: string, file = "requirements.txt", depth = 0): RequirementSpec[] {
  const abs = path.resolve(dir, file);
  const rel = path.relative(path.resolve(dir), abs);
  if (depth > 3 || rel.startsWith("..") || path.isAbsolute(rel)) return [];
  try {
    assertNoSymlinkWithin(dir, abs); // never read requirements through a symlink planted in the project
  } catch {
    return [];
  }
  let text: string;
  try {
    text = fs.readFileSync(abs, "utf-8");
  } catch {
    return [];
  }
  const out: RequirementSpec[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/(^|\s)#.*$/, "").trim();
    if (!line) continue;
    const inc = line.match(/^(?:-r|--requirement)[\s=]+(.+)$/);
    if (inc) {
      out.push(...scanRequirements(dir, inc[1].trim(), depth + 1));
      continue;
    }
    if (line.startsWith("-") || /^(git\+|https?:|file:|\.|\/)/i.test(line) || line.includes("@") || line.includes(";")) continue;
    const m = line.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:\[[^\]]*\])?\s*(.*)$/);
    if (!m) continue;
    const pin = m[2].match(/^={2,3}\s*([^\s,;]+)/);
    out.push({ name: normalizeDistName(m[1]), pinned: pin && !pin[1].includes("*") ? pin[1] : null, spec: m[2].trim() });
  }
  return out;
}

/** Parses requirements.txt (following `-r` includes). Skips options, URLs, editable installs and marker-conditional lines. */
export function parseRequirements(dir: string, file = "requirements.txt", depth = 0): Requirement[] {
  return scanRequirements(dir, file, depth).map(({ name, pinned }) => ({ name, pinned }));
}

const LIST_SCRIPT =
  'import importlib.metadata as m, json; print(json.dumps({d.metadata["Name"]: d.version for d in m.distributions() if d.metadata["Name"]}))';

/** Asks the venv's own interpreter which distributions are really installed. Null if the interpreter can't run. */
export function listInstalledPackages(venvDir: string): InstalledMap | null {
  try {
    const r = spawnSync(venvPython(venvDir), ["-c", LIST_SCRIPT], { encoding: "utf-8", timeout: 20000, windowsHide: true });
    if (r.status !== 0) return null;
    const raw = JSON.parse(r.stdout) as Record<string, string>;
    return Object.fromEntries(Object.entries(raw).map(([k, v]) => [normalizeDistName(k), v]));
  } catch {
    return null;
  }
}

/**
 * Verifies a project's .venv against its requirements by asking the venv interpreter,
 * not by looking at folders. An existing-but-empty .venv is reported as missing dependencies.
 */
export function checkPythonDeps(
  cwd: string,
  requirementsFile = "requirements.txt",
  listInstalled: (venvDir: string) => InstalledMap | null = listInstalledPackages
): DepCheck {
  const venvDir = path.join(cwd, ".venv");
  if (!fs.existsSync(venvPython(venvDir))) return { state: "no-venv", missing: [], mismatched: [] };
  const installed = listInstalled(venvDir);
  if (!installed) return { state: "no-venv", missing: [], mismatched: [] }; // interpreter is broken

  const reqs = parseRequirements(cwd, requirementsFile);
  if (reqs.length === 0) {
    // pyproject-only project: can't enumerate requirements, so only detect "nothing but pip/setuptools".
    const real = Object.keys(installed).filter((n) => !BASELINE.has(n));
    return { state: real.length > 0 ? "unverifiable" : "missing", missing: [], mismatched: [] };
  }
  const missing = reqs.filter((r) => !(r.name in installed)).map((r) => r.name);
  const mismatched = reqs
    .filter((r) => r.pinned && r.name in installed && looseVersion(installed[r.name]) !== looseVersion(r.pinned))
    .map((r) => `${r.name} (installed ${installed[r.name]}, required ${r.pinned})`);
  const state: DepState = missing.length ? "missing" : mismatched.length ? "mismatch" : "ok";
  return { state, missing, mismatched };
}

// ---------- tool-managed lockfiles (uv, Poetry, Pipenv) ----------

/** Names of packages a lockfile says must be installed (the project's own package is excluded). */
export function parseLockedPackages(dir: string, tool: "uv" | "poetry" | "pipenv"): string[] {
  const read = (name: string): string | null => {
    const abs = path.join(dir, name);
    try {
      assertNoSymlinkWithin(dir, abs);
      return fs.readFileSync(abs, "utf-8");
    } catch {
      return null;
    }
  };
  if (tool === "pipenv") {
    const text = read("Pipfile.lock");
    if (!text) return [];
    try {
      return Object.keys((JSON.parse(text) as { default?: Record<string, unknown> }).default ?? {}).map(normalizeDistName);
    } catch {
      return [];
    }
  }
  const text = read(tool === "uv" ? "uv.lock" : "poetry.lock");
  if (!text) return [];
  const names: string[] = [];
  for (const block of text.split(/^\[\[package\]\]\s*$/m).slice(1)) {
    const name = block.match(/^name\s*=\s*"([^"]+)"/m)?.[1];
    if (!name) continue;
    if (/^source\s*=\s*\{[^}]*\b(editable|virtual)\s*=\s*"\."/m.test(block)) continue; // the project itself
    names.push(normalizeDistName(name));
  }
  return names;
}

/**
 * Same idea as checkPythonDeps, for tool-managed environments: the project's `.venv` must exist and
 * contain every package the lockfile lists. Platform-specific packages can make this report "missing"
 * on another OS; the install commands are idempotent, so that only costs a quick re-run.
 */
export function checkLockedDeps(
  cwd: string,
  tool: "uv" | "poetry" | "pipenv",
  listInstalled: (venvDir: string) => InstalledMap | null = listInstalledPackages
): DepCheck {
  const venvDir = path.join(cwd, ".venv");
  if (!fs.existsSync(venvPython(venvDir))) return { state: "no-venv", missing: [], mismatched: [] };
  const installed = listInstalled(venvDir);
  if (!installed) return { state: "no-venv", missing: [], mismatched: [] };
  const locked = parseLockedPackages(cwd, tool);
  if (locked.length === 0) return { state: "unverifiable", missing: [], mismatched: [] };
  const missing = locked.filter((n) => !(n in installed));
  return { state: missing.length ? "missing" : "ok", missing, mismatched: [] };
}
