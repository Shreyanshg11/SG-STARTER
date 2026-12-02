import { useCallback, useEffect, useState } from "react";
import type { ProcessStatus, ProjectConfig, ServicesOverview } from "../../shared/types";
import { startServiceWithTrust } from "../startWithTrust";

const fmtUptime = (s: number | null) => (s === null ? "" : s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`);
const HEALTH_NOTE: Record<string, string> = {
  stopped: "not running",
  started: "process is running, port not open yet",
  listening: "port is open, no HTTP answer",
  responding: "answers HTTP, no success status",
  healthy: "healthy",
  unhealthy: "answers with a server error",
};

/** Every service of the project: state, real health, ports and URLs, uptime, last error, and per-service Start / Stop / Restart. */
export function ServicesPanel({ config, status }: { config: ProjectConfig; status: ProcessStatus }) {
  const [data, setData] = useState<ServicesOverview | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [restartHint, setRestartHint] = useState(false);

  const refresh = useCallback(() => {
    window.sgStarter.getServices(config.projectId, config.projectPath).then(setData).catch(() => setData(null));
  }, [config.projectId, config.projectPath]);

  useEffect(() => {
    setData(null);
    setMsg(null);
    setRestartHint(false);
    refresh();
    const t = setInterval(refresh, 3000);
    return () => clearInterval(t);
  }, [refresh, status]);

  async function act(id: string, what: "start" | "stop" | "restart") {
    setBusy(id);
    setMsg(null);
    try {
      if (what === "start") {
        const r = await startServiceWithTrust(config.projectId, config.projectPath, id);
        if (r.error) setMsg(r.error);
      } else if (what === "stop") await window.sgStarter.stopService(config.projectId, config.projectPath, id);
      else {
        const r = await window.sgStarter.restartService(config.projectId, config.projectPath, id);
        if (r.error) setMsg(r.error);
      }
    } finally {
      setBusy(null);
      refresh();
    }
  }

  async function writeSync(serviceId: string, variable: string) {
    const r = await window.sgStarter.applyEnvSync(config.projectId, config.projectPath, serviceId, variable);
    setMsg(r.applied ? `Wrote ${variable} to .env.local.` : r.reason === "cancelled" ? null : r.reason ?? "Not written.");
    if (r.restartRecommended) setRestartHint(true);
    refresh();
  }

  if (!data || data.services.length === 0) return null;
  return (
    <div className="updates-panel">
      <div className="updates-panel-header">
        <h4>Services</h4>
        <button className="chip-button" onClick={refresh}>Refresh</button>
      </div>
      {data.services.map((s) => (
        <div key={s.id} className="service-row">
          <div className="service-main">
            <strong>{s.label}</strong>
            <span className={`service-chip service-${s.state}`}>{s.state}</span>
            <span className={`service-chip health-${s.health.state}`} title={s.health.detail}>{s.health.state}</span>
            {s.url && (s.state === "running" ? <button className="chip-button" onClick={() => window.sgStarter.openServiceUrl(config.projectId, config.projectPath, s.id)}>{s.url}</button> : <span className="muted-inline">{s.url} (planned)</span>)}
          </div>
          <div className="muted-inline">
            {HEALTH_NOTE[s.health.state]}
            {s.pid != null && ` · PID ${s.pid}${s.childPids.length ? ` (+${s.childPids.length} child)` : ""}`}
            {s.uptimeSeconds !== null && ` · up ${fmtUptime(s.uptimeSeconds)}`}
            {s.exitCode !== null && ` · exit code ${s.exitCode}`}
          </div>
          {s.assignment?.changed && <p className="notice">{s.assignment.reason}.</p>}
          {s.assignment?.failed && <p className="notice">{s.assignment.reason}.</p>}
          {s.lastError && <p className="notice">{s.lastError}</p>}
          <div className="button-row">
            <button className="chip-button" disabled={busy !== null || s.state === "running"} onClick={() => act(s.id, "start")}>Start</button>
            <button className="chip-button" disabled={busy !== null || s.state !== "running"} onClick={() => act(s.id, "stop")}>Stop</button>
            <button className="chip-button" disabled={busy !== null} onClick={() => act(s.id, "restart")}>Restart</button>
          </div>
        </div>
      ))}
      {data.envSyncs.map((i) => (
        <p key={`${i.serviceId}${i.variable}`} className="muted-inline">
          {i.variable} → {i.value} for {i.serviceId} ({i.reason}). Injected at launch; your .env files are unchanged.{" "}
          <button className="chip-button" onClick={() => writeSync(i.serviceId, i.variable)}>Write to .env.local…</button>
        </p>
      ))}
      {data.warnings.map((w, i) => <p key={i} className="notice">{w}</p>)}
      {restartHint && (
        <p className="notice">
          Services read env files when they start.{" "}
          <button className="chip-button" onClick={async () => { setRestartHint(false); await window.sgStarter.restartProject(config.projectId, config.projectPath); refresh(); }}>Restart project</button>
        </p>
      )}
      {msg && <p className="notice">{msg}</p>}
    </div>
  );
}
