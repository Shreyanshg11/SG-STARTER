import { useEffect, useState } from "react";
import type { AppSettings } from "../../shared/types";

const ROWS: { key: keyof AppSettings; label: string; hint: string }[] = [
  { key: "closeToTray", label: "Close to system tray", hint: "Closing the window keeps projects running in the tray." },
  { key: "launchAtLogin", label: "Launch at Windows login", hint: "Starts minimized to the tray (needs 'Close to tray' to stay hidden)." },
  { key: "autoStartPinned", label: "Auto-start pinned projects", hint: "Starts every pinned project when SG Starter opens." },
  { key: "autoRestart", label: "Auto-restart on crash", hint: "Retries up to 3 times with a short delay." },
  { key: "notifications", label: "Crash notifications", hint: "Desktop notification when a project crashes." },
];

export function SettingsPanel({ onClose }: { onClose: () => void }) {
  const [settings, setSettings] = useState<AppSettings | null>(null);

  useEffect(() => {
    window.sgStarter.getSettings().then(setSettings);
  }, []);

  async function toggle(key: keyof AppSettings, value: boolean) {
    setSettings(await window.sgStarter.setSettings({ [key]: value }));
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="updates-panel-header">
          <h4>Settings</h4>
          <button className="chip-button" onClick={onClose}>
            Close
          </button>
        </div>
        {!settings ? (
          <p className="empty-state">Loading…</p>
        ) : (
          ROWS.map((r) => (
            <label key={r.key} className="setting-row">
              <input type="checkbox" checked={settings[r.key]} onChange={(e) => toggle(r.key, e.target.checked)} />
              <span>
                <strong>{r.label}</strong>
                <small>{r.hint}</small>
              </span>
            </label>
          ))
        )}
      </div>
    </div>
  );
}
