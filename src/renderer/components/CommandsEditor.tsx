import { useEffect, useState } from "react";
import type { ProjectConfig } from "../../shared/types";

interface Props {
  config: ProjectConfig;
  disabled: boolean;
  onSaved: (config: ProjectConfig) => void;
}

export function CommandsEditor({ config, disabled, onSaved }: Props) {
  const [open, setOpen] = useState(false);
  const [startText, setStartText] = useState("");
  const [installText, setInstallText] = useState("");
  const [ports, setPorts] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    setOpen(false);
    setMsg(null);
  }, [config.projectId]);

  useEffect(() => {
    if (!open) return;
    window.sgStarter.getCommands(config.projectPath).then((c) => {
      if (!c) return;
      setStartText(c.startText);
      setInstallText(c.installText);
      setPorts(c.ports);
    });
  }, [open, config.projectPath]);

  async function save() {
    const r = await window.sgStarter.saveCommands({ projectPath: config.projectPath, startText, installText, ports });
    if ("error" in r) setMsg(r.error);
    else {
      setMsg("Saved — used from the next Start.");
      onSaved(r);
    }
  }

  return (
    <div className="updates-panel">
      <div className="updates-panel-header">
        <h4>Custom commands</h4>
        <button className="chip-button" onClick={() => setOpen((o) => !o)}>
          {open ? "Hide" : "Edit"}
        </button>
      </div>
      {open && (
        <>
          <p className="muted-inline">One command per line. Use <code>folder :: command args</code> to run inside a subfolder.</p>
          <label className="field-label">Start commands</label>
          <textarea className="code-area code-area-sm" spellCheck={false} value={startText} onChange={(e) => setStartText(e.target.value)} />
          <label className="field-label">Install steps</label>
          <textarea className="code-area code-area-sm" spellCheck={false} value={installText} onChange={(e) => setInstallText(e.target.value)} />
          <label className="field-label">Ports (comma separated, one per start command)</label>
          <input className="search-input" value={ports} onChange={(e) => setPorts(e.target.value)} />
          <div className="button-row">
            <button className="primary-button" onClick={save} disabled={disabled}>
              Save commands
            </button>
            {msg && <span className="muted-inline">{msg}</span>}
          </div>
        </>
      )}
    </div>
  );
}
