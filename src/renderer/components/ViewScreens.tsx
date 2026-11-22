import { useCallback, useEffect, useState } from "react";
import type { AboutInfo, PortRow, RunningProject } from "../../shared/types";

const fmt = (s: number | null) => (s === null ? "" : s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`);

function usePoll<T>(load: () => Promise<T>, ms: number): [T | null, () => void] {
  const [data, setData] = useState<T | null>(null);
  const refresh = useCallback(() => { load().then(setData).catch(() => setData(null)); }, [load]);
  useEffect(() => { refresh(); const t = setInterval(refresh, ms); return () => clearInterval(t); }, [refresh, ms]);
  return [data, refresh];
}
const loadRunning = () => window.sgStarter.getRunningOverview();
const loadPorts = () => window.sgStarter.getPortsOverview();

/** Everything that is running right now, across all projects. */
export function RunningView() {
  const [data, refresh] = usePoll<RunningProject[]>(loadRunning, 3000);
  return (
    <div className="view-screen">
      <div className="updates-panel-header"><h3>Running processes</h3><button className="chip-button" onClick={refresh}>Refresh</button></div>
      {data && data.length === 0 && <p className="empty-state">Nothing is running. Start a project from the list.</p>}
      {data?.map((p) => (
        <div key={p.projectId} className="updates-panel">
          <div className="updates-panel-header">
            <h4>{p.projectName}</h4>
            <button className="chip-button" onClick={async () => { await window.sgStarter.stopProject(p.projectId); refresh(); }}>Stop all</button>
          </div>
          {p.services.map((s) => (
            <div key={s.id} className="service-row">
              <div className="service-main">
                <strong>{s.id}</strong>
                {s.url && <button className="chip-button" onClick={() => window.sgStarter.openServiceUrl(p.projectId, p.projectPath, s.id)}>{s.url}</button>}
                <span className="muted-inline">PID {s.pid ?? "?"}{s.childCount ? ` (+${s.childCount} child)` : ""} · up {fmt(s.uptimeSeconds)}</span>
                <button className="chip-button" onClick={async () => { await window.sgStarter.stopService(p.projectId, p.projectPath, s.id); refresh(); }}>Stop</button>
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Every configured port of every project: which are taken, by whom, and which projects clash. */
export function PortManagerView() {
  const [rows, refresh] = usePoll<PortRow[]>(loadPorts, 6000);
  async function kill(r: PortRow) {
    if (!r.owner?.pid || !window.confirm(`Stop ${r.owner.name ?? "this program"} (PID ${r.owner.pid}), which is using port ${r.port}?`)) return;
    await window.sgStarter.killPid(r.owner.pid);
    setTimeout(refresh, 800);
  }
  return (
    <div className="view-screen">
      <div className="updates-panel-header"><h3>Ports</h3><button className="chip-button" onClick={refresh}>Refresh</button></div>
      <p className="muted-inline">Ports a service would use, or is using now. SG Starter picks a free port automatically; a program can only be stopped here after you confirm.</p>
      {rows && rows.length === 0 && <p className="empty-state">No projects yet.</p>}
      {rows?.map((r) => (
        <p key={r.projectId + r.serviceId} className={r.inUse && !r.running ? "notice" : "muted-inline"}>
          <strong>{r.projectName}</strong> / {r.serviceId}: {r.port ?? "no port"}{" "}
          {r.running ? "(running, in use by this service)" : r.inUse ? `(in use by ${r.owner?.name ?? "another program"}${r.owner?.pid ? `, PID ${r.owner.pid}` : ""})` : r.port ? "(free)" : ""}
          {r.conflictsWith.length > 0 && ` · also wanted by ${r.conflictsWith.join(", ")}`}{" "}
          {!r.running && r.inUse && r.owner?.pid ? <button className="chip-button" onClick={() => kill(r)}>Stop it</button> : null}
        </p>
      ))}
    </div>
  );
}

const TIER_TITLE = { tier1: "Fully supported (implemented and tested)", tier2: "Experimental (detection tested, launching not verified)", tier3: "Generic fallbacks (no framework claim)" } as const;

/** Version, build details, what is supported and how well, and the protections that are active. */
export function AboutView() {
  const [info, setInfo] = useState<AboutInfo | null>(null);
  useEffect(() => { window.sgStarter.getAbout().then(setInfo).catch(() => setInfo(null)); }, []);
  if (!info) return <div className="view-screen"><p className="empty-state">Loading…</p></div>;
  return (
    <div className="view-screen">
      <h3>SG Starter {info.version}</h3>
      <p className="muted-inline">Electron {info.electron} · Chromium {info.chrome} · Node {info.node} · {info.platform} {info.arch}</p>
      <p className="muted-inline">Your settings and project history are kept in <code>{info.dataDir}</code> and are never deleted by an update.</p>
      {(["tier1", "tier2", "tier3"] as const).map((t) => (
        <div key={t} className="updates-panel">
          <h4>{TIER_TITLE[t]}</h4>
          <p className="muted-inline">{info.frameworks[t].map((f) => f.name).join(", ")}</p>
        </div>
      ))}
      <div className="updates-panel">
        <h4>Protections</h4>
        <ul className="muted-inline">{info.protections.map((p, i) => <li key={i}>{p}</li>)}</ul>
      </div>
    </div>
  );
}
