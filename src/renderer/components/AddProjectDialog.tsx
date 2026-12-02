import { useState } from "react";

/** One place to add a project: a folder, a ZIP, or a Git repository. Nothing runs until the project is reviewed. */
export function AddProjectDialog({ busy, onFolder, onZip, onClone, onClose }: { busy: boolean; onFolder: () => void; onZip: () => void; onClone: (url: string) => void; onClose: () => void }) {
  const [url, setUrl] = useState("");
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="updates-panel-header"><h4>Add a project</h4><button className="chip-button" onClick={onClose}>Close</button></div>
        <p className="muted-inline">SG Starter detects the framework, shows what it would install and run, and starts nothing until you approve it.</p>
        <div className="button-row">
          <button className="primary-button" disabled={busy} onClick={() => { onClose(); onFolder(); }}>Choose a folder…</button>
          <button className="primary-button" disabled={busy} onClick={() => { onClose(); onZip(); }}>Choose a ZIP…</button>
        </div>
        <label className="field-label">Or clone a Git repository</label>
        <div className="clone-row">
          <input className="search-input" placeholder="https://github.com/owner/repo or owner/repo" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === "Enter" && url.trim() && (onClose(), onClone(url.trim()))} />
          <button className="primary-button" disabled={busy || !url.trim()} onClick={() => { onClose(); onClone(url.trim()); }}>Clone</button>
        </div>
        <p className="muted-inline">You can also drag a folder or ZIP onto the window; you will be asked to confirm.</p>
      </div>
    </div>
  );
}
