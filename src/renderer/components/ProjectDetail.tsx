import { useEffect, useState } from "react";
import type { ProcessStatus, ProjectConfig } from "../../shared/types";
import { LiveLogs } from "./LiveLogs";
import { QuickActions } from "./QuickActions";
import { ProjectHealth } from "./ProjectHealth";
import { startWithTrust } from "../startWithTrust";
import { UpdatesPanel } from "./UpdatesPanel";
import { EnvEditor } from "./EnvEditor";
import { CommandsEditor } from "./CommandsEditor";
import { NetworkPanel } from "./NetworkPanel";
import { ServicesPanel } from "./ServicesPanel";
import { DetectionPanel, InstallFailurePanel, PythonCompatPanel } from "./SetupInfo";

interface ProjectDetailProps {
  config: ProjectConfig;
  status: ProcessStatus;
  onConfigChange?: (config: ProjectConfig) => void;
  onOpenSetup?: () => void;
}

export function ProjectDetail({ config, status, onConfigChange, onOpenSetup }: ProjectDetailProps) {
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Clear any stale error message when switching to a different project.
  useEffect(() => {
    setError(null);
    setStarting(false);
  }, [config.projectId]);

  async function handleStart() {
    setStarting(true);
    setError(null);
    try {
      const result = await startWithTrust(config.projectId, config.projectPath);
      if (result.error) setError(result.error);
    } finally {
      setStarting(false);
    }
  }

  async function handleStop() {
    await window.sgStarter.stopProject(config.projectId);
  }

  async function handleRestart() {
    setStarting(true);
    setError(null);
    try {
      const result = await window.sgStarter.restartProject(config.projectId, config.projectPath);
      if (result.error) setError(result.error);
    } finally {
      setStarting(false);
    }
  }

  const busy = status === "installing" || status === "updating" || starting;
  const statusLabel = status === "installing" ? "Setting up…" : status === "updating" ? "Updating…" : status;

  return (
    <div className="project-detail">
      <div className="project-detail-header">
        <div>
          <h2>{config.projectName}</h2>
          <p className="project-detail-framework">{config.displayName}</p>
        </div>
        <span className={`status-badge status-${status}`}>{statusLabel}</span>
      </div>

      <p className="project-detail-path">{config.projectPath}</p>

      <QuickActions config={config} />

      <div className="commands">
        {config.startCommands.map((cmd) => (
          <code key={cmd.id}>
            {cmd.command} {cmd.args.join(" ")}
          </code>
        ))}
      </div>

      {error && <p className="error-notice">{error}</p>}

      <div className="button-row">
        <button className="primary-button" onClick={handleStart} disabled={status === "running" || busy}>
          {busy ? "Working…" : "Start"}
        </button>
        <button className="secondary-button" onClick={handleStop} disabled={status !== "running"}>
          Stop
        </button>
        <button className="secondary-button" onClick={handleRestart} disabled={status !== "running" || busy}>
          Restart
        </button>
        <button className="secondary-button" onClick={onOpenSetup} disabled={!onOpenSetup}>
          Setup
        </button>
      </div>

      <ServicesPanel config={config} status={status} />

      <DetectionPanel config={config} />

      <InstallFailurePanel config={config} status={status} onRetry={handleStart} />

      <PythonCompatPanel config={config} />

      <NetworkPanel config={config} isRunning={status === "running"} />

      <CommandsEditor config={config} disabled={busy || status === "running"} onSaved={(c) => onConfigChange?.(c)} />

      <EnvEditor config={config} />

      <ProjectHealth config={config} isRunning={status === "running"} />

      <UpdatesPanel config={config} status={status} />

      <LiveLogs config={config} />
    </div>
  );
}
