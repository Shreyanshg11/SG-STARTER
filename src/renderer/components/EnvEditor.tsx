import { useEffect, useState } from "react";
import type { EnvFileData, ProjectConfig } from "../../shared/types";
import { maskEnvText } from "../../shared/maskEnv";

export function EnvEditor({ config }: { config: ProjectConfig }) {
  const [open, setOpen] = useState(false);
  const [targets, setTargets] = useState<string[]>([]);
  const [dir, setDir] = useState(".");
  const [data, setData] = useState<EnvFileData | null>(null);
  const [text, setText] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [needsRestart, setNeedsRestart] = useState(false);
  const [reveal, setReveal] = useState(false);

  useEffect(() => {
    setOpen(false);
    setData(null);
  }, [config.projectId]);

  useEffect(() => {
    if (!open) return;
    window.sgStarter.envTargets(config.projectPath).then((t) => {
      setTargets(t);
      setDir((d) => (t.includes(d) ? d : t[0] ?? "."));
    });
  }, [open, config.projectPath]);

  useEffect(() => {
    if (!open) return;
    window.sgStarter.readEnv(config.projectPath, dir).then((d) => {
      setData(d);
      setText(d.content);
      setReveal(false);
      setMsg(null);
    });
  }, [open, dir, config.projectPath]);

  async function save() {
    const r = await window.sgStarter.writeEnv(config.projectPath, dir, text);
    setMsg(r.saved ? (r.restartRecommended ? "Saved. Services read env files at start, so restart the project to apply it." : "Saved.") : r.error ?? "Could not save.");
    setNeedsRestart(!!r.restartRecommended);
    if (r.saved) setData(await window.sgStarter.readEnv(config.projectPath, dir));
  }

  function addMissing() {
    if (!data) return;
    const add = data.missingKeys.map((k) => `${k}=`).join("\n");
    setText((t) => (t && !t.endsWith("\n") ? `${t}\n` : t) + add + "\n");
  }

  return (
    <div className="updates-panel">
      <div className="updates-panel-header">
        <h4>Environment (.env)</h4>
        <button className="chip-button" onClick={() => setOpen((o) => !o)}>
          {open ? "Hide" : "Edit"}
        </button>
      </div>
      {open && (
        <>
          {targets.length > 1 && (
            <select className="search-input" value={dir} onChange={(e) => setDir(e.target.value)}>
              {targets.map((t) => (
                <option key={t} value={t}>
                  {t === "." ? "project root" : t}
                </option>
              ))}
            </select>
          )}
          {data && !data.exists && <p className="empty-state">No .env here yet — saving will create one.</p>}
          {data && data.missingKeys.length > 0 && (
            <p className="notice">
              Missing from .env: {data.missingKeys.join(", ")}{" "}
              <button className="chip-button" onClick={addMissing}>
                Add them
              </button>
            </p>
          )}
          {reveal ? (
            <textarea className="code-area" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
          ) : (
            <pre className="code-area" title="Secret values are hidden. Choose Edit to change the file.">{maskEnvText(text) || "(empty)"}</pre>
          )}
          <div className="button-row">
            {reveal ? (
              <>
                <button className="primary-button" onClick={async () => { await save(); setReveal(false); }}>Save .env</button>
                <button className="chip-button" onClick={() => setReveal(false)}>Hide secrets</button>
              </>
            ) : (
              <button className="chip-button" onClick={() => setReveal(true)}>Edit (shows secrets)</button>
            )}
            {msg && <span className="muted-inline">{msg}</span>}
            {needsRestart && (
              <button className="chip-button" onClick={async () => { setNeedsRestart(false); await window.sgStarter.restartProject(config.projectId, config.projectPath); }}>
                Restart project
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
