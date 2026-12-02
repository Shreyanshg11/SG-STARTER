import { useEffect, useState } from "react";
import type { ProjectConfig, SetupPlan } from "../../shared/types";
import { startWithTrust } from "../startWithTrust";

const STATE_LABEL: Record<string, string> = { done: "already installed", pending: "will run", restricted: "will run without install scripts", blocked: "blocked until install scripts are approved" };
const TRUST_TEXT: Record<string, string> = {
  review: "You have not approved this project yet. When you press the button, a separate window lists the exact commands and asks for your approval.",
  changed: "This project changed since you approved it. You will be asked again, with the changes listed.",
  environments: "An existing node_modules or .venv appeared. You will be asked to acknowledge it.",
  trusted: "You approved these commands before. They have not changed.",
};

const Section = ({ n, title, children }: { n: number; title: string; children: React.ReactNode }) => (
  <section className="wizard-section">
    <h4>{n}. {title}</h4>
    {children}
  </section>
);

/** One page that answers: what was detected, what is missing, what will run, on which ports, with which env variables. */
export function SetupWizard({ config, onClose }: { config: ProjectConfig; onClose: () => void }) {
  const [plan, setPlan] = useState<SetupPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    window.sgStarter.getSetupPlan(config.projectId, config.projectPath).then(setPlan).catch((e) => setError(String(e?.message ?? e)));
  }, [config.projectId, config.projectPath]);

  async function go() {
    setBusy(true);
    const r = await startWithTrust(config.projectId, config.projectPath);
    setBusy(false);
    if (r.error) setError(r.error);
    else onClose();
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal wizard" onClick={(e) => e.stopPropagation()}>
        <div className="updates-panel-header">
          <h4>Set up {config.projectName}</h4>
          <button className="chip-button" onClick={onClose}>Close</button>
        </div>
        {error && <p className="notice">{error}</p>}
        {!plan && !error && <p className="empty-state">Checking your project…</p>}
        {plan && (
          <>
            <Section n={1} title="What SG Starter detected">
              <p><strong>{plan.frameworkName}</strong>{plan.detection ? ` (${plan.detection.confidence}% confident, ${plan.detection.tier === "tier1" ? "fully supported" : plan.detection.tier === "tier2" ? "experimental" : "generic fallback"})` : ""}</p>
              {plan.detection?.warnings.map((w, i) => <p key={i} className="notice">{w}</p>)}
              <ul className="muted-inline">{plan.detection?.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
            </Section>
            <Section n={2} title="Tools it needs">
              {plan.tools.map((t) => (
                <p key={t.tool} className={t.installed ? "muted-inline" : "notice"}>
                  {t.installed ? "✓" : "✗"} {t.tool}{t.version ? ` · ${t.version}` : ""}{!t.installed && t.hint ? ` · ${t.hint}` : ""}
                </p>
              ))}
            </Section>
            <Section n={3} title="What will be installed">
              {plan.installSteps.length === 0 && <p className="muted-inline">Nothing to install.</p>}
              {plan.installSteps.map((s) => (
                <div key={`${s.cwd}${s.id}`}>
                  <p className={s.state === "blocked" ? "notice" : "muted-inline"}><code>{s.command}</code>{s.cwd !== "." ? ` in ${s.cwd}` : ""} · {STATE_LABEL[s.state]}</p>
                  {s.note && s.state !== "done" && <p className="muted-inline">{s.note}</p>}
                </div>
              ))}
            </Section>
            <Section n={4} title="Commands that will run">
              {plan.startCommands.map((c, i) => <p key={i} className="muted-inline"><code>{c}</code></p>)}
            </Section>
            <Section n={5} title="Ports">
              {plan.ports.map((p) => (
                <p key={p.serviceId} className={p.changed || p.failed ? "notice" : "muted-inline"}>
                  {p.serviceId}: {p.actual ?? "no port"}{p.changed ? ` (instead of ${p.desired}: ${p.reason})` : p.failed ? ` (${p.reason})` : ""}
                </p>
              ))}
            </Section>
            <Section n={6} title="Environment variables">
              {plan.env.targets.length === 0 && <p className="muted-inline">No .env files found.</p>}
              {plan.env.targets.map((t) => (
                <p key={t.dir} className={t.missingKeys.length ? "notice" : "muted-inline"}>
                  {t.dir === "." ? "project root" : t.dir}: {t.exists ? ".env found" : "no .env yet"}{t.missingKeys.length ? ` · missing: ${t.missingKeys.join(", ")}` : t.hasExample ? " · all keys from .env.example are set" : ""}
                </p>
              ))}
              {plan.env.syncs.map((i) => <p key={i.serviceId + i.variable} className="muted-inline">{i.variable} will be {i.value} for this run ({i.reason}). Your files are not changed.</p>)}
              {plan.env.warnings.map((w, i) => <p key={i} className="notice">{w}</p>)}
            </Section>
            <Section n={7} title="Approval">
              <p className="muted-inline">{TRUST_TEXT[plan.trust.state]}</p>
              <p className="muted-inline">Dependency install scripts: {plan.trust.installScripts ? "allowed" : "not allowed (installs run in restricted mode)"}.</p>
            </Section>
            {plan.blockers.map((b, i) => <p key={i} className="notice">{b}</p>)}
            <div className="button-row">
              <button className="primary-button" disabled={!plan.ready || busy} onClick={go}>{busy ? "Working…" : "Install and start"}</button>
              <button className="chip-button" onClick={onClose}>Not now</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
