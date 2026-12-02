import type { DetectionResult, Ecosystem, InstallStep, ProjectContext, StartCommand, SupportTier } from "../../../shared/types";
import { Evidence } from "../evidence";
import { detectNodePackageManager, pmExec, pmInstallStep, pmLabel, pmRun } from "../packageManager";
import { detectPythonTool, pyInstallSteps, type PyToolDecision } from "../pythonTooling";

export const scriptsOf = (ctx: ProjectContext): Record<string, string> => {
  const s = ctx.packageJson?.scripts;
  return s && typeof s === "object" ? Object.fromEntries(Object.entries(s as object).filter(([, v]) => typeof v === "string")) as Record<string, string> : {};
};

/** `--port 3005`, `-p 3005`, `PORT=3005` inside a script body. */
export function portFromText(text: string | null | undefined): number | null {
  const m = text?.match(/(?:--port[ =]|-p[ =]|PORT=)(\d{2,5})\b/);
  const n = m ? Number(m[1]) : NaN;
  return n >= 1 && n <= 65535 ? n : null;
}

interface NodeOpts {
  id: string;
  displayName: string;
  tier: SupportTier;
  evidence: Evidence;
  ports: number[];
  /** script names to look for, best first */
  scripts: string[];
  /** used when none of the scripts exist and the framework CLI is installed locally */
  exec?: { bin: string; args: string[] };
  warnings?: string[];
  commandId: string;
}

/** Builds a Node-ecosystem result: package manager, install step, start command and port, all chosen from the project's own files. */
export function nodeResult(ctx: ProjectContext, o: NodeOpts): DetectionResult {
  const pm = detectNodePackageManager(ctx);
  const scripts = scriptsOf(ctx);
  const script = o.scripts.find((s) => scripts[s]);
  const run = script ? pmRun(pm.pm, script) : o.exec ? pmExec(pm.pm, o.exec.bin, o.exec.args) : null;
  const ev = o.evidence;
  if (script) ev.add(`scripts.${script} is defined`, 5);
  const port = portFromText(script ? scripts[script] : null);
  const warnings = [...pm.warnings, ...(o.warnings ?? [])];
  if (!script && o.exec) warnings.push(`No ${o.scripts.join(" / ")} script in package.json; using the locally installed ${o.exec.bin} CLI.`);
  const start: StartCommand[] = run ? [{ id: o.commandId, label: run.label, command: run.command, args: run.args }] : [];

  return {
    frameworkId: o.id,
    displayName: o.displayName,
    confidence: ev.confidence,
    defaultPorts: [port ?? o.ports[0]],
    tier: o.tier,
    ecosystem: "node",
    reasons: [...ev.reasons, `package manager: ${pmLabel(pm)}`],
    warnings,
    runnable: run !== null,
    hasStartScript: script !== undefined,
    packageManager: pmLabel(pm),
    getInstallSteps: (): InstallStep[] => [pmInstallStep(pm.pm)],
    getStartCommands: () => start,
  };
}

interface PyOpts {
  id: string;
  displayName: string;
  tier: SupportTier;
  evidence: Evidence;
  ports: number[];
  warnings?: string[];
  build(decision: PyToolDecision): { command: string; args: string[]; label: string; id: string };
}

/** Builds a Python-ecosystem result with the project's own tool (pip, uv, Poetry or Pipenv). */
export function pythonResult(ctx: ProjectContext, o: PyOpts): DetectionResult {
  const d = detectPythonTool(ctx);
  const start = o.build(d);
  const install = pyInstallSteps(d);
  return {
    frameworkId: o.id,
    displayName: o.displayName,
    confidence: o.evidence.confidence,
    defaultPorts: o.ports,
    tier: o.tier,
    ecosystem: "python",
    reasons: [...o.evidence.reasons, `python tool: ${d.tool} (${d.reasons.join(", ") || "default"})`],
    warnings: [...d.warnings, ...(o.warnings ?? [])],
    runnable: true,
    pythonTool: d.tool,
    getInstallSteps: () => install,
    getStartCommands: (): StartCommand[] => [{ id: start.id, label: start.label, command: start.command, args: start.args }],
  };
}

/** Result for ecosystems without a package-manager choice (Go, Rust, JVM, .NET, ...). */
export function simpleResult(o: {
  id: string; displayName: string; tier: SupportTier; ecosystem: Ecosystem; evidence: Evidence; ports: number[];
  install: InstallStep[]; start: StartCommand[]; warnings?: string[];
}): DetectionResult {
  return {
    frameworkId: o.id, displayName: o.displayName, confidence: o.evidence.confidence, defaultPorts: o.ports,
    tier: o.tier, ecosystem: o.ecosystem, reasons: o.evidence.reasons, warnings: o.warnings ?? [], runnable: o.start.length > 0,
    getInstallSteps: () => o.install, getStartCommands: () => o.start,
  };
}

/** Finds the file that defines the app object (`FastAPI(`, `Flask(`, ...) among the usual entry points. */
export function findPyEntry(ctx: ProjectContext, pattern: RegExp, extra: string[] = []): { file: string; module: string; text: string } | null {
  for (const file of ["main.py", "app.py", "wsgi.py", "server.py", "run.py", "streamlit_app.py", "Home.py", "app/main.py", "api/main.py", "src/main.py", "src/app.py", "app/__init__.py", ...extra]) {
    const text = ctx.readText(file);
    if (text && pattern.test(text)) return { file, module: file.replace(/\/__init__\.py$/, "").replace(/\.py$/, "").replace(/\//g, "."), text };
  }
  return null;
}
