import { useState } from "react";
import type { ProjectConfig } from "../../shared/types";

interface QuickActionsProps {
  config: ProjectConfig;
}

export function QuickActions({ config }: QuickActionsProps) {
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<{ opened: boolean; error?: string }>) {
    setError(null);
    const result = await action();
    if (!result.opened && result.error) setError(result.error);
  }

  const firstPort = config.ports[0];

  return (
    <div className="quick-actions">
      <div className="quick-actions-row">
        <button className="chip-button" onClick={() => run(() => window.sgStarter.openFolder(config.projectPath))}>
          Open Folder
        </button>
        {firstPort != null && (
          <button
            className="chip-button"
            onClick={() => run(() => window.sgStarter.openInBrowser(config.projectId))}
          >
            Open in Browser
          </button>
        )}
        <button className="chip-button" onClick={() => run(() => window.sgStarter.openEditor("code", config.projectPath))}>
          VS Code
        </button>
        <button
          className="chip-button"
          onClick={() => run(() => window.sgStarter.openEditor("cursor", config.projectPath))}
        >
          Cursor
        </button>
        <button className="chip-button" onClick={() => run(() => window.sgStarter.openTerminal(config.projectPath))}>
          Terminal
        </button>
        <button className="chip-button" onClick={() => run(() => window.sgStarter.openGitHub(config.projectPath))}>
          GitHub
        </button>
        <button
          className="chip-button"
          onClick={async () => {
            setError(null);
            const r = await window.sgStarter.exportZip(config.projectPath);
            if (r.error) setError(r.error);
            else if (r.saved) setError(`Exported ${r.files} files (no node_modules, .git or .env secrets).`);
          }}
        >
          Export ZIP
        </button>
      </div>
      {error && <p className="quick-actions-error">{error}</p>}
    </div>
  );
}
