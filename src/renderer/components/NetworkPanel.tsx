import { useCallback, useEffect, useState } from "react";
import type { PortUsage, ProjectConfig } from "../../shared/types";

export function NetworkPanel({ config, isRunning }: { config: ProjectConfig; isRunning: boolean }) {
  const [usage, setUsage] = useState<PortUsage[]>([]);
  const [tunnelUrl, setTunnelUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setUsage(await window.sgStarter.inspectPorts(config.ports));
  }, [config.ports]);

  useEffect(() => {
    setMsg(null);
    refresh();
    window.sgStarter.getTunnel(config.projectId).then(setTunnelUrl);
    const t = setInterval(refresh, 6000);
    return () => clearInterval(t);
  }, [config.projectId, refresh]);

  async function kill(u: PortUsage) {
    if (u.pid == null || !window.confirm(`Kill ${u.name ?? "process"} (PID ${u.pid}) using port ${u.port}?`)) return;
    const r = await window.sgStarter.killPid(u.pid);
    setMsg(r.ok ? `Killed PID ${u.pid}.` : r.error ?? "Could not kill it.");
    setTimeout(refresh, 800);
  }

  async function share() {
    setBusy(true);
    setMsg("Starting tunnel… (first run may take a few seconds)");
    const r = await window.sgStarter.startTunnel(config.projectId, config.ports[0] ?? 3000);
    setBusy(false);
    setTunnelUrl(r.url ?? null);
    setMsg(r.error === "cancelled" ? null : r.error ?? null);
  }

  async function unshare() {
    await window.sgStarter.stopTunnel(config.projectId);
    setTunnelUrl(null);
  }

  if (config.ports.length === 0) return null;

  return (
    <div className="updates-panel">
      <div className="updates-panel-header">
        <h4>Ports &amp; sharing</h4>
        <button className="chip-button" onClick={refresh}>
          Refresh
        </button>
      </div>
      {usage.map((u) => (
        <div key={u.port} className="update-line">
          <span>
            :{u.port} — {u.inUse ? `in use${u.name ? ` by ${u.name}` : ""}${u.pid != null ? ` (PID ${u.pid})` : ""}` : "free"}
          </span>
          {u.inUse && u.pid != null && (
            <button className="chip-button" onClick={() => kill(u)}>
              Kill
            </button>
          )}
        </div>
      ))}
      <div className="button-row" style={{ marginTop: 10 }}>
        {tunnelUrl ? (
          <>
            <code className="tunnel-url">{tunnelUrl}</code>
            <button className="chip-button" onClick={() => navigator.clipboard.writeText(tunnelUrl)}>
              Copy
            </button>
            <button className="chip-button" onClick={unshare}>
              Stop sharing
            </button>
          </>
        ) : (
          <button className="chip-button" onClick={share} disabled={busy || !isRunning} title={isRunning ? "" : "Start the project first"}>
            {busy ? "Starting…" : "Share public link"}
          </button>
        )}
      </div>
      {msg && <p className="muted-inline">{msg}</p>}
    </div>
  );
}
