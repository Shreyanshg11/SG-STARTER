import { useEffect, useMemo, useState } from "react";
import type { ProcessStatus, ProjectConfig, ProjectRegistryEntry } from "../shared/types";
import { ProjectCard } from "./components/ProjectCard";
import { ProjectDetail } from "./components/ProjectDetail";
import { CommandPalette, type PaletteItem } from "./components/CommandPalette";
import { startWithTrust } from "./startWithTrust";
import { OrphanBanner } from "./components/OrphanBanner";
import { AddProjectDialog } from "./components/AddProjectDialog";
import { SetupWizard } from "./components/SetupWizard";
import { AboutView, PortManagerView, RunningView } from "./components/ViewScreens";
import { SettingsPanel } from "./components/SettingsPanel";

function undetectedMessage(result: { projectPath: string; candidates?: { path: string; displayName: string }[]; notice?: string }, prefix: string): string {
  if (result.candidates?.length) {
    return `${prefix ? prefix + " no" : "No"} single application found in "${result.projectPath}", but it contains ${result.candidates.length}: ${result.candidates.map((c) => c.displayName).join(", ")}. Add the one you want as its own project.`;
  }
  return `${prefix ? prefix + " no" : "No"} known framework ${prefix ? "was " : ""}detected in "${result.projectPath}" yet.`;
}

export function Dashboard() {
  const [projects, setProjects] = useState<ProjectRegistryEntry[]>([]);
  const [statuses, setStatuses] = useState<Record<string, ProcessStatus>>({});
  const [search, setSearch] = useState("");
  const [selectedConfig, setSelectedConfig] = useState<ProjectConfig | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loadingAdd, setLoadingAdd] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [wizardFor, setWizardFor] = useState<ProjectConfig | null>(null);
  const [view, setView] = useState<"projects" | "running" | "ports" | "about">("projects");

  async function refreshProjects() {
    const list = await window.sgStarter.listProjects();
    setProjects(list);
  }

  useEffect(() => {
    refreshProjects();

    const unsubscribe = window.sgStarter.onStatusChange(({ projectId, status }) => {
      setStatuses((prev) => ({ ...prev, [projectId]: status }));
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function handleClone(url: string) {
    if (!url.trim()) return;
    setLoadingAdd(true);
    setNotice(`Cloning ${url.trim()}…`);
    try {
      const result = await window.sgStarter.cloneRepo(url.trim());
      if ("error" in result) {
        setNotice(`Clone failed: ${result.error}`);
        return;
      }
      if (!result.detected) {
        setNotice(undetectedMessage(result, "Cloned, but"));
        return;
      }
      await refreshProjects();
      setSelectedConfig(result.config);
      setView("projects");
      if (result.isFirstRun) setWizardFor(result.config);
      setNotice(`Cloned "${result.config.projectName}".`);
    } finally {
      setLoadingAdd(false);
    }
  }

  async function handleStartPinned() {
    const r = await window.sgStarter.startPinned();
    setNotice(
      r.started || r.needReview
        ? `${r.started ? `Starting ${r.started} pinned project(s). ` : ""}${r.needReview ? `${r.needReview} need a one-time review: open them and press Start.` : ""}`
        : "No pinned projects — pin a project with the star first."
    );
  }

  async function handleAddProject(source: "folder" | "zip" | { path: string } = "folder") {
    setLoadingAdd(true);
    setNotice(null);
    try {
      const result =
        source === "zip"
          ? await window.sgStarter.addZip()
          : typeof source === "object"
            ? await window.sgStarter.addFromPath(source.path)
            : await window.sgStarter.addProject();
      if (!result) return; // user cancelled the picker

      if (!result.detected) {
        setNotice(undetectedMessage(result, ""));
        return;
      }

      await refreshProjects();
      setSelectedConfig(result.config);
      setView("projects");
      if (result.isFirstRun) setWizardFor(result.config);
      if (result.notice) setNotice(result.notice);
      else if (result.isFirstRun) {
        setNotice(`First time opening "${result.config.projectName}" — configuration saved to .sgstarter/.`);
      }
    } finally {
      setLoadingAdd(false);
    }
  }

  async function handleSelectCard(project: ProjectRegistryEntry) {
    const result = await window.sgStarter.openProject(project.projectPath);
    if (result.detected) {
      setSelectedConfig(result.config);
    } else {
      setNotice(`Couldn't reopen "${project.projectName}" — the folder may have moved.`);
    }
  }

  async function handleTogglePin(project: ProjectRegistryEntry) {
    const updated = await window.sgStarter.togglePin(project.projectId, !project.pinned);
    if (updated) {
      setProjects((prev) => prev.map((p) => (p.projectId === updated.projectId ? updated : p)));
    }
  }

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return projects;
    return projects.filter(
      (p) => p.projectName.toLowerCase().includes(query) || p.projectPath.toLowerCase().includes(query)
    );
  }, [projects, search]);

  const pinned = filtered.filter((p) => p.pinned);
  const recent = [...filtered.filter((p) => !p.pinned)].sort((a, b) => {
    const aTime = a.lastRunAt ?? a.createdAt;
    const bTime = b.lastRunAt ?? b.createdAt;
    return bTime.localeCompare(aTime);
  });

  async function handleToggleRun(p: ProjectRegistryEntry) {
    if ((statuses[p.projectId] ?? "stopped") === "running") await window.sgStarter.stopProject(p.projectId);
    else await startWithTrust(p.projectId, p.projectPath);
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if (file) handleAddProject({ path: window.sgStarter.getPathForFile(file) });
  }

  const paletteItems: PaletteItem[] = [
    { id: "add", label: "Add project folder", run: () => handleAddProject("folder") },
    { id: "zip", label: "Add project from ZIP", run: () => handleAddProject("zip") },
    { id: "clone", label: "Add a project (folder, ZIP or Git)…", run: () => setAddOpen(true) },
    { id: "pinned", label: "Start all pinned projects", run: handleStartPinned },
    { id: "settings", label: "Open settings", run: () => setSettingsOpen(true) },
    ...projects.flatMap((p): PaletteItem[] => [
      { id: `open-${p.projectId}`, label: `Open ${p.projectName}`, hint: p.displayName, run: () => handleSelectCard(p) },
      { id: `start-${p.projectId}`, label: `Start ${p.projectName}`, run: () => void startWithTrust(p.projectId, p.projectPath) },
      { id: `stop-${p.projectId}`, label: `Stop ${p.projectName}`, run: () => void window.sgStarter.stopProject(p.projectId) },
    ]),
    ...(selectedConfig
      ? [
          { id: "sel-vscode", label: `Open ${selectedConfig.projectName} in VS Code`, run: () => void window.sgStarter.openEditor("code", selectedConfig.projectPath) },
          { id: "sel-term", label: `Open terminal in ${selectedConfig.projectName}`, run: () => void window.sgStarter.openTerminal(selectedConfig.projectPath) },
        ]
      : []),
  ];

  return (
    <div className="dashboard" onDragOver={(e) => e.preventDefault()} onDrop={handleDrop}>
      <aside className="dashboard-sidebar">
        <div className="dashboard-sidebar-header">
          <h1>SG Starter</h1>
          <button className="primary-button" onClick={() => setAddOpen(true)} disabled={loadingAdd}>
            {loadingAdd ? "Working…" : "+ Add project"}
          </button>
        </div>
        <div className="sidebar-actions">
          <button className="chip-button" onClick={handleStartPinned}>
            ▶ Start pinned
          </button>
          <button className="chip-button" onClick={() => setPaletteOpen(true)} title="Ctrl+K">
            Ctrl+K
          </button>
          <button className="chip-button" onClick={() => setSettingsOpen(true)}>
            Settings
          </button>
        </div>
        <div className="sidebar-actions">
          {(["projects", "running", "ports", "about"] as const).map((v) => (
            <button key={v} className={`chip-button ${view === v ? "chip-active" : ""}`} onClick={() => setView(v)}>
              {{ projects: "Projects", running: "Running", ports: "Ports", about: "About" }[v]}
            </button>
          ))}
        </div>

        <input
          className="search-input"
          placeholder="Search projects…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />

        <OrphanBanner />
        {notice && <p className="notice">{notice}</p>}

        {pinned.length > 0 && (
          <section className="project-section">
            <h4>Pinned</h4>
            <div className="project-list">
              {pinned.map((p) => (
                <ProjectCard
                  key={p.projectId}
                  project={p}
                  status={statuses[p.projectId] ?? "stopped"}
                  selected={selectedConfig?.projectId === p.projectId}
                  onSelect={() => { setView("projects"); handleSelectCard(p); }}
                  onToggleRun={() => handleToggleRun(p)}
                  onTogglePin={() => handleTogglePin(p)}
                />
              ))}
            </div>
          </section>
        )}

        <section className="project-section">
          <h4>{pinned.length > 0 ? "All Projects" : "Recent"}</h4>
          {recent.length === 0 && pinned.length === 0 && (
            <p className="empty-state">No projects yet — click "Add Project" to get started.</p>
          )}
          <div className="project-list">
            {recent.map((p) => (
              <ProjectCard
                key={p.projectId}
                project={p}
                status={statuses[p.projectId] ?? "stopped"}
                selected={selectedConfig?.projectId === p.projectId}
                onSelect={() => { setView("projects"); handleSelectCard(p); }}
                  onToggleRun={() => handleToggleRun(p)}
                onTogglePin={() => handleTogglePin(p)}
              />
            ))}
          </div>
        </section>
      </aside>

      <main className="dashboard-main">
        {view === "running" ? (
          <RunningView />
        ) : view === "ports" ? (
          <PortManagerView />
        ) : view === "about" ? (
          <AboutView />
        ) : selectedConfig ? (
          <ProjectDetail config={selectedConfig} status={statuses[selectedConfig.projectId] ?? "stopped"} onConfigChange={setSelectedConfig} onOpenSetup={() => setWizardFor(selectedConfig)} />
        ) : (
          <div className="dashboard-empty">
            <p>Select a project, or add a new one, to get started.</p>
          </div>
        )}
      </main>

      {paletteOpen && <CommandPalette items={paletteItems} onClose={() => setPaletteOpen(false)} />}
      {settingsOpen && <SettingsPanel onClose={() => setSettingsOpen(false)} />}
      {addOpen && <AddProjectDialog busy={loadingAdd} onFolder={() => handleAddProject("folder")} onZip={() => handleAddProject("zip")} onClone={handleClone} onClose={() => setAddOpen(false)} />}
      {wizardFor && <SetupWizard config={wizardFor} onClose={() => setWizardFor(null)} />}
    </div>
  );
}
