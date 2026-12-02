import { useState } from "react";
import type { ProcessStatus, ProjectConfig } from "../../shared/types";

interface OutdatedPackage {
  name: string;
  current: string;
  latest: string;
}

interface UpdateCheckResult {
  npm: OutdatedPackage[];
  pip: OutdatedPackage[];
}

interface UpdatesPanelProps {
  config: ProjectConfig;
  status: ProcessStatus;
}

export function UpdatesPanel({ config, status }: UpdatesPanelProps) {
  const [result, setResult] = useState<UpdateCheckResult | null>(null);
  const [checking, setChecking] = useState(false);

  async function handleCheck() {
    setChecking(true);
    try {
      const outcome = await window.sgStarter.checkUpdates(config.projectPath);
      setResult(outcome);
    } finally {
      setChecking(false);
    }
  }

  async function handleUpdate(ecosystem: "npm" | "pip") {
    await window.sgStarter.runUpdate(config.projectId, config.projectPath, ecosystem);
    await handleCheck();
  }

  const totalOutdated = (result?.npm.length ?? 0) + (result?.pip.length ?? 0);
  const busy = status === "updating";

  return (
    <div className="updates-panel">
      <div className="updates-panel-header">
        <h4>Dependency Updates</h4>
        <button className="secondary-button" onClick={handleCheck} disabled={checking || busy}>
          {checking ? "Checking…" : busy ? "Updating…" : "Check for Updates"}
        </button>
      </div>

      {result && totalOutdated === 0 && <p className="empty-state">Everything is up to date.</p>}

      {result && result.npm.length > 0 && (
        <div className="update-group">
          <div className="update-group-header">
            <span>npm ({result.npm.length} outdated)</span>
            <button className="chip-button" onClick={() => handleUpdate("npm")} disabled={busy}>
              Update
            </button>
          </div>
          {result.npm.map((pkg) => (
            <p key={pkg.name} className="update-line">
              {pkg.name}: {pkg.current} → {pkg.latest}
            </p>
          ))}
        </div>
      )}

      {result && result.pip.length > 0 && (
        <div className="update-group">
          <div className="update-group-header">
            <span>pip ({result.pip.length} outdated)</span>
            <button className="chip-button" onClick={() => handleUpdate("pip")} disabled={busy}>
              Update
            </button>
          </div>
          {result.pip.map((pkg) => (
            <p key={pkg.name} className="update-line">
              {pkg.name}: {pkg.current} → {pkg.latest}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
