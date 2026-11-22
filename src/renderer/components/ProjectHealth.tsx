import { useEffect, useRef, useState } from "react";
import type { ProjectConfig, ProjectHealthSnapshot } from "../../shared/types";

interface ProjectHealthProps {
  config: ProjectConfig;
  /** Only poll for fresh CPU/RAM while the project is actually running. */
  isRunning: boolean;
}

function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function Sparkline({ values, label, unit }: { values: number[]; label: string; unit: string }) {
  const max = Math.max(1, ...values);
  const pts = values.map((v, i) => `${values.length === 1 ? 0 : (i / (values.length - 1)) * 100},${28 - (v / max) * 26}`).join(" ");
  return (
    <div className="spark">
      <span className="health-stat-label">
        {label} (last {values.length} samples, max {Math.round(max)}
        {unit})
      </span>
      <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="spark-svg">
        <polyline points={pts} fill="none" stroke="var(--accent)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  );
}

export function ProjectHealth({ config, isRunning }: ProjectHealthProps) {
  const [health, setHealth] = useState<ProjectHealthSnapshot | null>(null);
  const [history, setHistory] = useState<{ cpu: number[]; mem: number[] }>({ cpu: [], mem: [] });
  const lastProject = useRef(config.projectPath);

  useEffect(() => {
    let cancelled = false;

    async function refresh() {
      const snapshot = await window.sgStarter.getProjectHealth(config.projectPath);
      if (cancelled) return;
      setHealth(snapshot);
      const reset = lastProject.current !== config.projectPath;
      lastProject.current = config.projectPath;
      if (snapshot?.cpuPercent != null || snapshot?.memoryMB != null) {
        setHistory((h) => ({
          cpu: [...(reset ? [] : h.cpu), snapshot.cpuPercent ?? 0].slice(-40),
          mem: [...(reset ? [] : h.mem), snapshot.memoryMB ?? 0].slice(-40),
        }));
      } else if (reset) setHistory({ cpu: [], mem: [] });
    }

    refresh();
    const interval = setInterval(refresh, isRunning ? 5000 : 20000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [config.projectPath, isRunning]);

  if (!health) return <div className="health-panel health-panel-loading">Loading health…</div>;

  return (
    <div className="health-panel">
      <div className="health-grid">
        <div className="health-stat">
          <span className="health-stat-label">CPU</span>
          <span className="health-stat-value">{health.cpuPercent != null ? `${health.cpuPercent}%` : "—"}</span>
        </div>
        <div className="health-stat">
          <span className="health-stat-label">Memory</span>
          <span className="health-stat-value">{health.memoryMB != null ? `${health.memoryMB} MB` : "—"}</span>
        </div>
        <div className="health-stat">
          <span className="health-stat-label">Uptime</span>
          <span className="health-stat-value">
            {health.runningTimeSeconds != null ? formatDuration(health.runningTimeSeconds) : "—"}
          </span>
        </div>
        <div className="health-stat">
          <span className="health-stat-label">Project Size</span>
          <span className="health-stat-value">{health.projectSizeMB != null ? `${health.projectSizeMB} MB` : "—"}</span>
        </div>
        <div className="health-stat">
          <span className="health-stat-label">Disk Free</span>
          <span className="health-stat-value">
            {health.disk ? `${health.disk.freeGB} / ${health.disk.totalGB} GB` : "—"}
          </span>
        </div>
        <div className="health-stat">
          <span className="health-stat-label">Dependencies</span>
          <span className="health-stat-value">
            {[
              health.dependencyCounts.npm != null ? `${health.dependencyCounts.npm} npm` : null,
              health.dependencyCounts.python != null ? `${health.dependencyCounts.python} pip` : null,
            ]
              .filter(Boolean)
              .join(", ") || "—"}
          </span>
        </div>
      </div>

      {history.cpu.length > 1 && (
        <div className="spark-row">
          <Sparkline values={history.cpu} label="CPU" unit="%" />
          <Sparkline values={history.mem} label="Memory" unit=" MB" />
        </div>
      )}

      <div className="health-versions">
        {health.versions.map((v) => (
          <span key={v.tool} className={`version-chip ${v.installed ? "" : "version-chip-missing"}`}>
            {v.tool}: {v.installed ? v.version : "not found"}
          </span>
        ))}
      </div>
    </div>
  );
}
