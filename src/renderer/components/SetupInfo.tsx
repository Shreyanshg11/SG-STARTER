import { useEffect, useState } from "react";
import type { InstallFailure, ProjectConfig, ProcessStatus, PythonCompatReport } from "../../shared/types";

/** Config files can come from an untrusted folder: only render plain strings, never assume the shape. */
const strings = (v: unknown, max = 40): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, max) : []);

const TIER_LABEL: Record<string, string> = {
  tier1: "Fully supported",
  tier2: "Experimental: detection is tested, launching is not verified",
  tier3: "Generic fallback: SG Starter makes no claim about the framework",
};

/** Why this framework was detected, how confident SG Starter is, and what looked odd. */
export function DetectionPanel({ config }: { config: ProjectConfig }) {
  const [open, setOpen] = useState(false);
  const d = config.detection;
  if (!d || typeof d !== "object") return null;
  const reasons = strings(d.reasons);
  const warnings = strings(d.warnings);
  const tier = typeof d.tier === "string" ? d.tier : "tier3";
  return (
    <div className="updates-panel">
      <div className="updates-panel-header">
        <h4>
          Detected: {config.displayName} <span className="muted-inline">({Number(d.confidence) || 0}% confident)</span>
        </h4>
        <button className="chip-button" onClick={() => setOpen((o) => !o)}>
          {open ? "Hide" : "Why?"}
        </button>
      </div>
      <p className={tier === "tier1" ? "muted-inline" : "notice"}>{TIER_LABEL[tier] ?? TIER_LABEL.tier3}</p>
      {warnings.map((w, i) => (
        <p key={i} className="notice">{w}</p>
      ))}
      {open && (
        <ul className="muted-inline">
          {reasons.map((r, i) => (
            <li key={i}>{r}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** What went wrong in the last install, in plain words, with steps to fix it and a retry button. */
export function InstallFailurePanel({ config, status, onRetry }: { config: ProjectConfig; status: ProcessStatus; onRetry: () => void }) {
  const [failure, setFailure] = useState<InstallFailure | null>(null);
  const [showOutput, setShowOutput] = useState(false);

  useEffect(() => {
    if (status !== "error") {
      setFailure(null);
      return;
    }
    window.sgStarter.getInstallFailure(config.projectId).then(setFailure);
  }, [status, config.projectId]);

  if (!failure) return null;
  const details = `${failure.stepLabel}\n$ ${failure.command}\nexit code: ${failure.exitCode ?? "none"}\n${failure.summary}\n\n${failure.outputTail}`;
  return (
    <div className="updates-panel">
      <div className="updates-panel-header">
        <h4>Setup failed: {failure.stepLabel}</h4>
        <span className="muted-inline">{failure.errorClass}{failure.attempts > 1 ? `, tried ${failure.attempts} times` : ""}</span>
      </div>
      <p className="notice">{failure.summary}</p>
      <ol className="muted-inline">
        {failure.recovery.map((r, i) => (
          <li key={i}>{r}</li>
        ))}
      </ol>
      <div className="button-row">
        <button className="primary-button" onClick={onRetry}>Retry</button>
        <button className="chip-button" onClick={() => setShowOutput((o) => !o)}>{showOutput ? "Hide output" : "Show output"}</button>
        <button className="chip-button" onClick={() => navigator.clipboard.writeText(details)}>Copy details</button>
      </div>
      {showOutput && <pre className="code-area">{failure.outputTail || "(no output captured)"}</pre>}
    </div>
  );
}

const verdict = (v: boolean | null) => (v === null ? "no declared constraint" : v ? "fits" : "does not fit");

/** Which installed Python versions fit the project, with 3.12 and 3.13 called out. Only shown for Python projects. */
export function PythonCompatPanel({ config }: { config: ProjectConfig }) {
  const [reports, setReports] = useState<PythonCompatReport[]>([]);
  useEffect(() => {
    let cancelled = false;
    window.sgStarter.getPythonCompat(config.projectPath).then((r) => !cancelled && setReports(r)).catch(() => !cancelled && setReports([]));
    return () => { cancelled = true; };
  }, [config.projectPath, config.projectId]);

  if (reports.length === 0) return null;
  return (
    <div className="updates-panel">
      <div className="updates-panel-header"><h4>Python compatibility</h4></div>
      {reports.map((r) => (
        <div key={r.dir}>
          <p className="muted-inline">
            {r.dir === "." ? "Project root" : r.dir} · {r.tool}
            {r.constraint ? ` · requires ${r.constraint} (${r.constraintSource})` : " · no Python version declared"}
          </p>
          {r.targets.map((t) => (
            <p key={t.version} className={t.packageIssues.length || t.satisfiesConstraint === false ? "notice" : "muted-inline"}>
              Python {t.version}: {t.installed ? "installed" : "not installed"}, {verdict(t.satisfiesConstraint)}
              {t.packageIssues.map((p, i) => (<span key={i}><br />• {p}</span>))}
            </p>
          ))}
          {r.runtimes.length > 0 && <p className="muted-inline">Found: {r.runtimes.map((x) => `${x.command} (${x.version})`).join(", ")}</p>}
          {r.recommendations.map((x, i) => (<p key={i} className="notice">{x}</p>))}
          <p className="muted-inline">{r.heuristicNote}</p>
        </div>
      ))}
    </div>
  );
}
