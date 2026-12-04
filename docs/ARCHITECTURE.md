# SG Starter — Architecture & Implementation Roadmap

## 1. Stack decision: Electron, not Tauri

You gave me the choice, so here's the reasoning:

| Concern | Electron | Tauri |
|---|---|---|
| Spawning/managing npm, pip, venv, uvicorn, docker compose processes | Native Node `child_process`, mature ecosystem (`tree-kill`, `ps-tree`, `execa`) | Would need to shell out from Rust and re-implement tree-tracking; less mature for this |
| Cross-platform process trees (kill only *this* project's processes, not all node.exe) | `tree-kill` + PID bookkeeping — well-trodden | Possible via `sysinfo` crate, more manual plumbing |
| System metrics (CPU/RAM/disk per process) | Built-in OS tools (`ps`, PowerShell/CIM, `du`/`df`), no npm package | Needs Rust crates + custom bridging |
| Bundle size / RAM footprint | Larger | Smaller |
| Your stated preference | Explicitly first choice | Fallback |

**Verdict: Electron + React + TypeScript.** The whole app is fundamentally "spawn and supervise other people's dev-server processes," and Node's process ecosystem is the more natural, better-supported fit. Tauri's main edge (smaller/faster) doesn't outweigh the process-management maturity gap for this specific use case.

## 2. High-level architecture

```
┌─────────────────────────────────────────────────────────────┐
│                        Electron Main Process                 │
│  ┌───────────────┐  ┌────────────────┐  ┌──────────────────┐ │
│  │ Project        │  │ Detection       │  │ Process           │ │
│  │ Registry       │  │ Engine          │  │ Manager           │ │
│  │ (global config)│  │ (plugin system) │  │ (spawn/kill trees)│ │
│  └───────────────┘  └────────────────┘  └──────────────────┘ │
│  ┌───────────────┐  ┌────────────────┐  ┌──────────────────┐ │
│  │ Port Manager   │  │ Health Monitor  │  │ Log Service        │ │
│  │                │  │ (CPU/RAM/disk)  │  │ (stream + persist) │ │
│  └───────────────┘  └────────────────┘  └──────────────────┘ │
│                         IPC Bridge (contextBridge, typed)      │
└─────────────────────────────────────────────────────────────┘
                                │
┌─────────────────────────────────────────────────────────────┐
│                     Renderer (React + TS)                     │
│  Dashboard │ Project Cards │ Search │ Log Viewer │ Health Panel│
│  Settings  │ First-Run Wizard │ Quick Actions                 │
└─────────────────────────────────────────────────────────────┘
```

### 2.1 Plugin (detector) architecture

Every framework is a self-contained plugin implementing one interface:

```ts
interface FrameworkDetector {
  id: string;                 // "react-vite", "fastapi", "nextjs", ...
  priority: number;            // resolves conflicts when multiple match
  detect(projectPath: string): Promise<DetectionResult | null>;
  getInstallSteps(ctx: ProjectContext): InstallStep[];
  getStartCommand(ctx: ProjectContext): StartCommand;
  getDefaultPorts(ctx: ProjectContext): number[];
}
```

The Detection Engine loads all plugins from a `detectors/` directory, runs them concurrently against a project folder, and takes the highest-priority match (e.g., a folder with both `package.json` and `requirements.txt` resolves to "React + FastAPI" via a composite detector rather than two separate ones fighting for it).

Adding a new framework later = drop in one new file implementing the interface. No changes to core needed.

### 2.2 Data layout

```
~/.sgstarter/                     # global app data
  global-config.json              # registered projects, recents, pinned, settings
  logs/app.log

<any-project>/.sgstarter/         # per-project, created on first run
  config.json                     # detected framework, commands, ports, terminal prefs
  history.json                    # run history, timestamps, durations
  logs/
    backend.log
    frontend.log
    system.log
```

### 2.3 Process management model

- Every spawned process is registered in an in-memory `ProcessRegistry` keyed by `projectId`.
- On spawn, Node's `child_process.spawn` is used with `detached` process groups (Windows: `taskkill /T /F /PID` semantics via a tree-kill equivalent) so the *entire* subtree (e.g., `npm run dev` → spawns `vite`) is tracked.
- **Stop** walks that specific tree and kills only those PIDs — never a blanket "kill all node.exe/python.exe."
- Port Manager checks `net.createServer().listen()` availability before start; on conflict, picks the next free port and, if the framework has a dev-server proxy config (e.g. Vite proxy to a FastAPI backend), rewrites it before launch.

## 3. Implementation roadmap (module-by-module)

I'll build and hand off one module at a time so each is reviewable and testable in isolation, rather than one giant drop.

| Phase | Module | Deliverable |
|---|---|---|
| 0 | **Scaffolding** | Electron + React + TS project skeleton, build tooling (electron-builder, vite for renderer), lint/format config, folder structure |
| 1 | **Detection Engine** | Plugin interface + 4 initial detectors: React+Vite, Next.js, FastAPI, Express |
| 2 | **Process Manager** | Spawn/stop with PID-tree tracking, cross-platform kill logic |
| 3 | **Config & Registry** | `.sgstarter/` read/write, global registry, recents/pinned persistence |
| 4 | **Dashboard UI** | Project cards, search, pinned/recent, status indicators (static data first, wired to backend after) |
| 5 | **Live Logs** | IPC log streaming from spawned processes to a searchable/downloadable log viewer |
| 6 | **First-Run Wizard** | Dependency checks (Node/Python/Git/npm/pip), venv creation, install progress UI |
| 7 | **Health Monitor** | Per-process CPU/RAM from the OS process table (`ps` on POSIX, PowerShell/CIM on Windows, no npm package), project size, disk space (`df`; `wmic` on Windows, which recent Windows 11 no longer ships, so it may show as unavailable there; unverified), versions panel |
| 8 | **Quick Actions** | Open in VS Code / Cursor / folder / GitHub / terminal / browser |
| 9 | **Auto-Update Checks** | Outdated dependency detection (`npm outdated`, `pip list --outdated`) + update button |
| 10 | **Theming** | Dark glassmorphism, Windows 11–style visual pass across all screens |
| 11 | **Packaging** | electron-builder config, installer, auto-update channel (optional) |
| Future | **Extended plugins** | Docker/Compose, Kubernetes, Ollama/LLM servers, Supabase, Firebase, local DB detectors |

Each phase will land as working code with its own short README section and, once you have a git repo, would map to its own commit/PR.

## 4. Suggested first step

Phase 0 + Phase 1 together give you something real to look at fast: a running Electron shell that can point at a folder and correctly print "this is a React+Vite project" / "this is a FastAPI project" etc. Everything else builds on top of that.
