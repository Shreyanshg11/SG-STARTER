import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import type { PythonCompatReport, PythonRuntimeReport } from "../../shared/types";
import { buildProjectContext } from "../detection/contextBuilder";
import { detectPythonTool, tomlSections } from "../detection/pythonTooling";
import { assertNoSymlinkWithin } from "../utils/safeFs";
import { scanRequirements } from "./pythonDeps";

// ---------- version specifiers (PEP 440 subset + Poetry ^ ~ || ) ----------

const parseV = (v: string): number[] => v.split(".").map((x) => parseInt(x, 10) || 0);
export function compareVersions(a: string, b: string): number {
  const x = parseV(a), y = parseV(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}
const cmpArr = (a: number[], b: number[]) => compareVersions(a.join("."), b.join("."));

function clauseOk(version: string, clause: string): boolean {
  const v = parseV(version);
  const c = clause.trim();
  if (!c || c === "*") return true;
  const caret = c.match(/^\^\s*(\d+(?:\.\d+)*)$/);
  if (caret) {
    const lo = parseV(caret[1]);
    const hi = lo[0] > 0 ? [lo[0] + 1] : lo.length > 1 && lo[1] > 0 ? [0, lo[1] + 1] : [0, 0, (lo[2] ?? 0) + 1];
    return cmpArr(v, lo) >= 0 && cmpArr(v, hi) < 0;
  }
  const tilde = c.match(/^~(?!=)\s*(\d+(?:\.\d+)*)$/);
  if (tilde) {
    const lo = parseV(tilde[1]);
    const hi = lo.length === 1 ? [lo[0] + 1] : [lo[0], lo[1] + 1];
    return cmpArr(v, lo) >= 0 && cmpArr(v, hi) < 0;
  }
  const m = c.match(/^(===|==|!=|~=|>=|<=|>|<)\s*(\d+(?:\.\d+)*)(\.\*)?$/);
  if (!m) return true; // unknown syntax: never claim incompatibility from something we cannot read
  const ver = parseV(m[2]);
  const prefix = ver.every((n, i) => v[i] === n);
  switch (m[1]) {
    case "==": case "===": return m[3] ? prefix : cmpArr(v, ver) === 0;
    case "!=": return m[3] ? !prefix : cmpArr(v, ver) !== 0;
    case "~=": {
      const hi = ver.slice(0, -1);
      hi[hi.length - 1] += 1;
      return cmpArr(v, ver) >= 0 && cmpArr(v, hi) < 0;
    }
    case ">=": return cmpArr(v, ver) >= 0;
    case ">": return cmpArr(v, ver) > 0;
    case "<=": return cmpArr(v, ver) <= 0;
    default: return cmpArr(v, ver) < 0;
  }
}

/** Does `version` (e.g. "3.12.3") satisfy a specifier such as ">=3.9,<3.13", "^3.10", "~=3.11" or "^3.8 || ^3.10"? */
export function satisfiesSpec(version: string, spec: string): boolean {
  return spec.split("||").some((alt) => alt.trim().split(/\s*,\s*|\s+(?=[<>=!~^])/).every((cl) => clauseOk(version, cl)));
}

// ---------- the Python version a project asks for ----------

function readSafe(dir: string, name: string): string | null {
  try {
    const abs = path.join(dir, name);
    assertNoSymlinkWithin(dir, abs);
    return fs.readFileSync(abs, "utf-8");
  } catch {
    return null;
  }
}
const exactToSpec = (v: string): string => (/^\d+$/.test(v) || /^\d+\.\d+$/.test(v) ? `==${v}.*` : `==${v}`);

export function findPythonConstraint(dir: string): { constraint: string; source: string } | null {
  const py = readSafe(dir, "pyproject.toml");
  if (py) {
    const req = py.match(/^\s*requires-python\s*=\s*["']([^"']+)["']/m)?.[1];
    if (req) return { constraint: req, source: "pyproject.toml requires-python" };
    const poetry = tomlSections(py).get("tool.poetry.dependencies")?.match(/^\s*python\s*=\s*["']([^"']+)["']/m)?.[1];
    if (poetry) return { constraint: poetry, source: "pyproject.toml [tool.poetry.dependencies] python" };
  }
  const pipfile = readSafe(dir, "Pipfile");
  if (pipfile) {
    const requires = tomlSections(pipfile).get("requires") ?? "";
    const full = requires.match(/python_full_version\s*=\s*["']([^"']+)["']/)?.[1];
    const ver = requires.match(/python_version\s*=\s*["']([^"']+)["']/)?.[1];
    if (full) return { constraint: exactToSpec(full), source: "Pipfile [requires] python_full_version" };
    if (ver) return { constraint: exactToSpec(ver), source: "Pipfile [requires] python_version" };
  }
  const pv = readSafe(dir, ".python-version")?.split(/\r?\n/).map((l) => l.trim()).find((l) => /^\d+(\.\d+){0,2}$/.test(l));
  if (pv) return { constraint: exactToSpec(pv), source: ".python-version" };
  const rt = readSafe(dir, "runtime.txt")?.match(/^python-(\d+(?:\.\d+){0,2})/m)?.[1];
  if (rt) return { constraint: exactToSpec(rt), source: "runtime.txt" };
  return null;
}

// ---------- packages known to lack wheels for 3.12 / 3.13 (heuristic, can be out of date) ----------

/** First release that ships wheels for each Python version. A built-in list: it can be out of date. */
export const WHEEL_HINTS: Record<string, { py312?: string; py313?: string }> = {
  numpy: { py312: "1.26.0", py313: "2.1.0" },
  pandas: { py312: "2.1.1", py313: "2.2.3" },
  scipy: { py312: "1.11.2", py313: "1.14.1" },
  pillow: { py312: "10.1.0", py313: "11.0.0" },
  lxml: { py312: "5.0.0", py313: "5.3.0" },
  "psycopg2-binary": { py312: "2.9.9", py313: "2.9.10" },
  greenlet: { py312: "3.0.0", py313: "3.1.0" },
  grpcio: { py312: "1.59.0", py313: "1.67.0" },
  "scikit-learn": { py312: "1.3.2", py313: "1.5.2" },
  torch: { py312: "2.2.0", py313: "2.5.0" },
  matplotlib: { py312: "3.8.0", py313: "3.9.2" },
  numba: { py312: "0.59.0", py313: "0.61.0" },
  aiohttp: { py312: "3.9.0", py313: "3.10.6" },
  pyarrow: { py312: "14.0.0", py313: "18.0.0" },
  "pydantic-core": { py312: "2.14.0" },
  tensorflow: { py312: "2.16.1" },
};

interface HintIssue {
  text: string;
  fix: string;
}
export function wheelIssues(reqs: { name: string; pinned: string | null; spec: string }[], minor: string): HintIssue[] {
  const key = minor === "3.12" ? "py312" : minor === "3.13" ? "py313" : null;
  if (!key) return [];
  const issues: HintIssue[] = [];
  for (const r of reqs) {
    const min = WHEEL_HINTS[r.name]?.[key];
    if (!min) continue;
    const fix = `Upgrade ${r.name} to >=${min}, or use a Python version it supports. SG Starter will not change your pins automatically.`;
    if (r.pinned && compareVersions(r.pinned, min) < 0) {
      issues.push({ text: `${r.name}==${r.pinned} has no wheels for Python ${minor} (first supported release is ${min}).`, fix });
      continue;
    }
    const upper = r.spec.match(/<(=?)\s*(\d+(?:\.\d+)*)/);
    if (upper) {
      const c = compareVersions(upper[2], min);
      if ((upper[1] === "" && c <= 0) || (upper[1] === "=" && c < 0)) {
        issues.push({ text: `${r.name}${r.spec.replace(/\s+/g, "")} caps the version below ${min}, the first release for Python ${minor}.`, fix });
      }
    }
  }
  return issues;
}

// ---------- installed interpreters ----------

export type Exec = (command: string, args: string[]) => string | null;
export const defaultExec: Exec = (command, args) => {
  try {
    return execFileSync(command, args, { encoding: "utf-8", timeout: 5000, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  } catch {
    return null;
  }
};

export function detectPythonRuntimes(exec: Exec = defaultExec, platform: NodeJS.Platform = process.platform): { version: string; command: string }[] {
  const found = new Map<string, { version: string; command: string }>();
  const add = (out: string | null, command: string) => {
    const m = out?.match(/Python (\d+)\.(\d+)\.(\d+)/);
    if (m && !found.has(`${m[1]}.${m[2]}`)) found.set(`${m[1]}.${m[2]}`, { version: `${m[1]}.${m[2]}.${m[3]}`, command });
  };
  // On Windows "python3" is normally the Microsoft Store stub (opens the Store instead of running Python): try it last.
  for (const c of process.platform === "win32" ? ["python", "python3"] : ["python3", "python"]) add(exec(c, ["--version"]), c);
  if (platform === "win32") {
    const minors = new Set([...(exec("py", ["-0p"]) ?? "").matchAll(/-(?:V:)?(\d+\.\d+)/g)].map((m) => m[1]));
    for (const minor of minors) add(exec("py", [`-${minor}`, "--version"]), `py -${minor}`);
  } else {
    for (const minor of ["3.13", "3.12", "3.11", "3.10"]) add(exec(`python${minor}`, ["--version"]), `python${minor}`);
  }
  return [...found.values()];
}

const minorOf = (v: string): string => v.split(".").slice(0, 2).join(".");

/** Python compatibility for the project in `dir`: declared constraint, installed interpreters, and 3.12 / 3.13 verdicts. Null if `dir` is not a Python project. */
export function buildPythonCompatReport(dir: string, exec: Exec = defaultExec, platform: NodeJS.Platform = process.platform): PythonCompatReport | null {
  const ctx = buildProjectContext(dir);
  if (ctx.requirementsTxt === null && ctx.pyprojectToml === null && ctx.pipfile === null) return null;
  const found = findPythonConstraint(dir);
  const reqs = scanRequirements(dir);
  const fits = (version: string): boolean | null => (found ? satisfiesSpec(version, found.constraint) : null);
  const issueTexts = (minor: string) => wheelIssues(reqs, minor).map((i) => i.text);

  const runtimes: PythonRuntimeReport[] = detectPythonRuntimes(exec, platform).map((r) => ({
    version: r.version, command: r.command, satisfiesConstraint: fits(r.version), packageIssues: issueTexts(minorOf(r.version)),
  }));
  const targets = ["3.12", "3.13"].map((v) => ({
    version: v,
    installed: runtimes.some((r) => minorOf(r.version) === v),
    satisfiesConstraint: found ? satisfiesSpec(`${v}.0`, found.constraint) || satisfiesSpec(`${v}.99`, found.constraint) : null,
    packageIssues: issueTexts(v),
  }));

  const recommendations: string[] = [];
  const good = runtimes.find((r) => r.satisfiesConstraint !== false && r.packageIssues.length === 0);
  const def = runtimes[0];
  if (runtimes.length === 0) recommendations.push("No Python interpreter was found. Install Python 3.12 or 3.13 from https://www.python.org/downloads/.");
  else if (def && (def.satisfiesConstraint === false || def.packageIssues.length > 0)) {
    if (good) {
      recommendations.push(`The default Python (${def.version}) does not fit this project, but ${good.command} (${good.version}) does. Create the environment with it: ${good.command} -m venv .venv (SG Starter will not delete an existing .venv; remove it yourself first).`);
    } else {
      const wanted = targets.find((t) => !t.installed && t.satisfiesConstraint !== false && t.packageIssues.length === 0);
      if (wanted) recommendations.push(`No installed Python fits this project. Install Python ${wanted.version}, then create the environment with it.`);
    }
  }
  const seen = new Set<string>();
  for (const minor of ["3.12", "3.13"]) for (const i of wheelIssues(reqs, minor)) if (!seen.has(i.fix)) { seen.add(i.fix); recommendations.push(i.fix); }

  return {
    dir, tool: detectPythonTool(ctx).tool, constraint: found?.constraint ?? null, constraintSource: found?.source ?? null,
    runtimes, targets, recommendations,
    heuristicNote: "Declared constraints come from your project files. Package hints are a built-in list of the first releases that ship wheels for each Python version; it can be out of date, so treat it as a warning, not a verdict.",
  };
}
