import type { InstallStep, ProjectContext } from "../../shared/types";
import { normalizeDistName, parseRequirements } from "../setup/pythonDeps";

export type PyTool = "pip" | "uv" | "poetry" | "pipenv";
export interface PyToolDecision {
  tool: PyTool;
  reasons: string[];
  warnings: string[];
  /** where dependencies are declared, for the install step */
  source: "requirements" | "pyproject" | "lock" | "pipfile" | "none";
}

const WIN = process.platform === "win32";
export const venvBin = (name: string): string => (WIN ? `.venv\\Scripts\\${name}` : `.venv/bin/${name}`);

// ---------- declared dependencies (not substring matching: "flask-cors" is not "flask") ----------

function quotedNames(text: string): string[] {
  return [...text.matchAll(/["']\s*([A-Za-z0-9][A-Za-z0-9._-]*)/g)].map((m) => normalizeDistName(m[1]));
}

export function tomlSections(text: string): Map<string, string> {
  const out = new Map<string, string>();
  const re = /^\[([^\]\n]+)\]\s*$/gm;
  const marks = [...text.matchAll(re)];
  marks.forEach((m, i) => out.set(m[1].trim(), text.slice(m.index! + m[0].length, marks[i + 1]?.index ?? text.length)));
  return out;
}

/** Package names declared in pyproject.toml: PEP 621, dependency groups, and Poetry tables. */
export function parsePyprojectDeps(text: string): string[] {
  const names: string[] = [];
  for (const [header, body] of tomlSections(text)) {
    if (header === "project") {
      // `dependencies = [ "a>=1", "b[extra]" ]` — find the closing bracket outside of quotes.
      let collecting = false;
      for (const line of body.split("\n")) {
        const start = !collecting && /^\s*dependencies\s*=\s*\[/.test(line);
        if (start) collecting = true;
        if (!collecting) continue;
        names.push(...quotedNames(start ? line.slice(line.indexOf("[") + 1) : line));
        if (line.replace(/"[^"]*"|'[^']*'/g, '""').includes("]")) collecting = false;
      }
    } else if (header === "project.optional-dependencies" || header === "dependency-groups") {
      names.push(...quotedNames(body));
    } else if (/^tool\.poetry\.(dependencies|dev-dependencies|group\.[^.]+\.dependencies)$/.test(header)) {
      for (const m of body.matchAll(/^([A-Za-z0-9][A-Za-z0-9._-]*)\s*=/gm)) if (m[1].toLowerCase() !== "python") names.push(normalizeDistName(m[1]));
    }
  }
  return names;
}

export function parsePipfileDeps(text: string): string[] {
  const names: string[] = [];
  for (const [header, body] of tomlSections(text)) {
    if (header === "packages" || header === "dev-packages") {
      for (const m of body.matchAll(/^["']?([A-Za-z0-9][A-Za-z0-9._-]*)["']?\s*=/gm)) names.push(normalizeDistName(m[1]));
    }
  }
  return names;
}

const depCache = new WeakMap<ProjectContext, Set<string>>();
export function pyDeclaredDeps(ctx: ProjectContext): Set<string> {
  const hit = depCache.get(ctx);
  if (hit) return hit;
  const out = new Set<string>(parseRequirements(ctx.path).map((r) => r.name));
  if (ctx.pyprojectToml) parsePyprojectDeps(ctx.pyprojectToml).forEach((n) => out.add(n));
  if (ctx.pipfile) parsePipfileDeps(ctx.pipfile).forEach((n) => out.add(n));
  depCache.set(ctx, out);
  return out;
}
export const pyDeclares = (ctx: ProjectContext, pkg: string): boolean => pyDeclaredDeps(ctx).has(normalizeDistName(pkg));

// ---------- which tool manages this project's Python environment ----------

export function detectPythonTool(ctx: ProjectContext): PyToolDecision {
  const has = (n: string) => ctx.entries.includes(n);
  const py = ctx.pyprojectToml ?? "";
  const warnings: string[] = [];
  const signals: { tool: PyTool; reason: string; source: PyToolDecision["source"] }[] = [];

  if (has("uv.lock")) signals.push({ tool: "uv", reason: "uv.lock found", source: "lock" });
  else if (/^\s*\[tool\.uv[\].]/m.test(py)) signals.push({ tool: "uv", reason: "[tool.uv] in pyproject.toml", source: "pyproject" });
  if (has("poetry.lock")) signals.push({ tool: "poetry", reason: "poetry.lock found", source: "lock" });
  else if (/^\s*\[tool\.poetry[\].]/m.test(py)) signals.push({ tool: "poetry", reason: "[tool.poetry] in pyproject.toml", source: "pyproject" });
  if (has("Pipfile.lock")) signals.push({ tool: "pipenv", reason: "Pipfile.lock found", source: "lock" });
  else if (has("Pipfile")) signals.push({ tool: "pipenv", reason: "Pipfile found", source: "pipfile" });

  // A lockfile beats a tool table, which beats a bare Pipfile.
  const rank = (s: (typeof signals)[number]) => (s.source === "lock" ? 0 : s.source === "pyproject" ? 1 : 2);
  signals.sort((a, b) => rank(a) - rank(b));

  if (signals.length > 0) {
    const pick = signals[0];
    const others = signals.slice(1).map((s) => s.reason);
    if (others.length) warnings.push(`Several Python tools are configured (${[pick.reason, ...others].join("; ")}). Using ${pick.tool}.`);
    if (has("requirements.txt")) warnings.push(`requirements.txt is also present; ${pick.tool} is used and requirements.txt is ignored.`);
    if (has("pdm.lock") || /^\s*\[tool\.pdm[\].]/m.test(py)) warnings.push("PDM is not supported yet.");
    return { tool: pick.tool, reasons: [pick.reason], warnings, source: pick.source };
  }
  if (has("pdm.lock") || /^\s*\[tool\.pdm[\].]/m.test(py)) warnings.push("PDM is not supported yet; falling back to pip where possible.");
  if (ctx.requirementsTxt !== null) return { tool: "pip", reasons: ["requirements.txt found"], warnings, source: "requirements" };
  if (ctx.pyprojectToml !== null) return { tool: "pip", reasons: ["pyproject.toml found (no lockfile or tool table)"], warnings, source: "pyproject" };
  return { tool: "pip", reasons: [], warnings, source: "none" };
}

// ---------- commands per tool ----------

export function pyInstallSteps(d: PyToolDecision): InstallStep[] {
  switch (d.tool) {
    case "uv":
      // --no-install-project: do not build/install the project's own package (that runs its build backend).
      return [{ id: "uv-sync", label: "Install packages (uv sync)", command: "uv", args: ["sync", "--no-install-project"] }];
    case "poetry":
      return [{ id: "poetry-install", label: "Install packages (poetry install)", command: "poetry", args: ["install", "--no-root"] }];
    case "pipenv":
      return [{ id: "pipenv-install", label: "Install packages (pipenv install)", command: "pipenv", args: ["install"] }];
    default: {
      const venv: InstallStep = { id: "create-venv", label: "Create virtual environment", command: "python", args: ["-m", "venv", ".venv"] };
      if (d.source === "pyproject") {
        return [venv, { id: "pip-install", label: "Install project (pip install -e .)", command: venvBin("pip"), args: ["install", "-e", "."] }];
      }
      if (d.source === "requirements") {
        return [venv, { id: "pip-install", label: "Install Python packages", command: venvBin("pip"), args: ["install", "-r", "requirements.txt"] }];
      }
      return [venv];
    }
  }
}

/** Runs a console script (uvicorn, gunicorn, ...) inside the project's environment. `uv run --no-sync` never installs implicitly. */
export function pyExec(d: PyToolDecision, bin: string, args: string[]): { command: string; args: string[] } {
  if (d.tool === "uv") return { command: "uv", args: ["run", "--no-sync", bin, ...args] };
  if (d.tool === "poetry") return { command: "poetry", args: ["run", bin, ...args] };
  if (d.tool === "pipenv") return { command: "pipenv", args: ["run", bin, ...args] };
  return { command: venvBin(bin), args };
}

/** Runs `python -m <module>` inside the project's environment. */
export function pyModule(d: PyToolDecision, module: string, args: string[]): { command: string; args: string[] } {
  if (d.tool === "pip") return { command: venvBin("python"), args: ["-m", module, ...args] };
  return pyExec(d, "python", ["-m", module, ...args]);
}

/** Runs a script file with the environment's Python. */
export function pyScript(d: PyToolDecision, file: string, args: string[] = []): { command: string; args: string[] } {
  if (d.tool === "pip") return { command: venvBin("python"), args: [file, ...args] };
  return pyExec(d, "python", [file, ...args]);
}
