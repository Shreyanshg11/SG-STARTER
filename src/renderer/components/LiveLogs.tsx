import { useEffect, useMemo, useState } from "react";
import type { LogEvent, ProjectConfig } from "../../shared/types";

interface LiveLogsProps {
  config: ProjectConfig;
}

interface TabInfo {
  id: string;
  label: string;
}

const SYSTEM_TAB: TabInfo = { id: "system", label: "System" };

function bucketFor(log: LogEvent): string {
  return log.stream === "system" ? "system" : log.commandId;
}

export function LiveLogs({ config }: LiveLogsProps) {
  const [logsByBucket, setLogsByBucket] = useState<Record<string, string[]>>({});
  const [extraTabs, setExtraTabs] = useState<TabInfo[]>([]);
  const [activeTab, setActiveTab] = useState<string>(config.startCommands[0]?.id ?? "system");
  const [search, setSearch] = useState("");
  const [level, setLevel] = useState<"all" | "errors">("all");
  const [copied, setCopied] = useState(false);

  // Known tabs up front: one per start command, one per install step (in case setup logs appear), plus System.
  const baseTabs: TabInfo[] = useMemo(() => {
    const commandTabs = config.startCommands.map((c) => ({ id: c.id, label: c.label }));
    const installTabs = config.installSteps.map((s) => ({ id: s.id, label: s.label }));
    return [...commandTabs, ...installTabs];
  }, [config]);

  const allTabs: TabInfo[] = useMemo(() => {
    const seen = new Set<string>();
    const merged: TabInfo[] = [];
    for (const tab of [...baseTabs, ...extraTabs, SYSTEM_TAB]) {
      if (seen.has(tab.id)) continue;
      seen.add(tab.id);
      merged.push(tab);
    }
    return merged;
  }, [baseTabs, extraTabs]);

  useEffect(() => {
    setLogsByBucket({});
    setExtraTabs([]);
    setActiveTab(config.startCommands[0]?.id ?? "system");

    const unsubscribe = window.sgStarter.onLog((log: LogEvent) => {
      if (log.projectId !== config.projectId) return;
      const bucket = bucketFor(log);

      setLogsByBucket((prev) => ({
        ...prev,
        [bucket]: [...(prev[bucket] ?? []).slice(-499), `${log.timestamp.slice(11, 19)} [${log.stream}] ${log.chunk.trim()}`],
      }));

      // A log bucket we didn't already know about (e.g. an install step not in config.installSteps
      // for some reason) still gets a visible tab rather than silently disappearing.
      setExtraTabs((prev) => (prev.some((t) => t.id === bucket) || bucket === "system" ? prev : [...prev, { id: bucket, label: bucket }]));
    });

    return unsubscribe;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.projectId]);

  async function handleDownload() {
    await window.sgStarter.downloadLog(config.projectPath, activeTab);
  }

  const activeLines = logsByBucket[activeTab] ?? [];
  const isError = (line: string) => /\[stderr\]|\b(error|exception|traceback|failed|fatal|ERR!)\b/i.test(line);
  const byLevel = level === "errors" ? activeLines.filter(isError) : activeLines;
  const filteredLines = search.trim()
    ? byLevel.filter((line) => line.toLowerCase().includes(search.trim().toLowerCase()))
    : byLevel;

  async function copyLastError() {
    const errs = activeLines.filter(isError);
    // Copy the last error line plus a little trailing context (stack traces span lines).
    const lastIdx = activeLines.lastIndexOf(errs[errs.length - 1] ?? "");
    const text = lastIdx >= 0 ? activeLines.slice(Math.max(0, lastIdx - 5), lastIdx + 6).join("\n") : "";
    if (!text) return;
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div className="live-logs">
      <div className="live-logs-toolbar">
        <div className="log-tabs">
          {allTabs.map((tab) => (
            <button
              key={tab.id}
              className={`log-tab ${activeTab === tab.id ? "log-tab-active" : ""}`}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="log-actions">
          <input
            className="log-search-input"
            placeholder="Search logs…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button className="secondary-button log-download-button" onClick={() => setLevel((l) => (l === "all" ? "errors" : "all"))}>
            {level === "all" ? "All" : "Errors only"}
          </button>
          <button className="secondary-button log-download-button" onClick={copyLastError}>
            {copied ? "Copied" : "Copy last error"}
          </button>
          <button className="secondary-button log-download-button" onClick={handleDownload}>
            Download
          </button>
        </div>
      </div>

      <pre className="log-tail">
        {filteredLines.length > 0
          ? filteredLines.map((line, i) => (
              <span key={i} className={isError(line) ? "log-line-error" : undefined}>
                {line}
                {"\n"}
              </span>
            ))
          : search.trim()
            ? "No matching lines."
            : "No output yet."}
      </pre>
    </div>
  );
}
