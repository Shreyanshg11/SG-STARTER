# SG Starter

One-click launcher for local dev projects. Point it at a folder, it detects the
framework, and starts/stops the right processes — no manual terminal commands.

See `docs/ARCHITECTURE.md` for the full design and roadmap. This repo currently
implements **Phase 0 (scaffolding)** and **Phase 1 (detection engine)**.

## Status

| Phase | Status |
|---|---|
| 0 — Scaffolding | ✅ Done |
| 1 — Detection Engine (React+Vite, Next.js, FastAPI, Express, composite detection) | ✅ Done, tested |
| 2 — Process Manager (spawn/stop with PID-tree tracking, crash detection) | ✅ Done, tested |
| 3 — Config & Registry (`.sgstarter/` persistence, global recents/pinned) | ✅ Done, tested |
| 4 — Dashboard UI (cards, search, pinned/recent, status indicators) | ✅ Done |
| 5 — Live Logs (per-process tabs, search, download, persisted to disk) | ✅ Done, tested |
| 6 — First-Run Setup (tool checks, auto-install on first Start, skips completed steps) | ✅ Done, tested |
| 7 — Project Health (CPU/RAM, disk, project size, uptime, versions, dep counts) | ✅ Done, tested |
| 8 — Quick Actions (folder, editor, terminal, GitHub, browser) | ✅ Done, tested |
| 9 — Auto-Update checks (npm/pip outdated + one-click update) | ✅ Done, tested |
| Port conflict detection & reassignment | ✅ Done, tested |
| Future | Docker/Compose, Kubernetes, Ollama/LLM servers, Supabase, Firebase, local DB detectors — see `docs/ARCHITECTURE.md` |

## Setup (on your own machine — this was built in a sandbox with no network access,
## so dependencies have not been installed or run here)

```bash
npm install
npm run dev        # starts Vite renderer + watches main process, then run:
npm start           # in a second terminal; loads the BUILT window (run `npm run build` first).
                    # For live reload instead: set SG_STARTER_DEV=1 before `npm start` (PowerShell: $env:SG_STARTER_DEV="1")
```

For day-to-day development you'll likely want a single combined script — the
`dev` script already runs both watchers concurrently; add a small wait-on step
before `electron .` if you want one command to do everything. That's a Phase 0
polish item, intentionally left simple for now.

### Type-check

```bash
npm run typecheck
```

### Run the detection engine's test suite

```bash
npm test
```

## How detection works

Every framework is a plugin in `src/main/detection/detectors/` implementing the
`FrameworkDetector` interface (`src/shared/types.ts`). The engine
(`src/main/detection/engine.ts`) runs every detector against a project folder and:

- Picks the single highest-confidence match if only one ecosystem matches.
- **Combines** a JS-ecosystem match (React+Vite, Next.js, Express) with a
  Python-ecosystem match (FastAPI) into a composite result — e.g. a folder with
  both `package.json` (React+Vite) and `requirements.txt` (FastAPI) is detected
  as "React + Vite + FastAPI" and returns **two** start commands, one per process.

### Adding a new framework

1. Create `src/main/detection/detectors/<name>.ts` implementing `FrameworkDetector`.
2. Add it to the array in `src/main/detection/detectors/index.ts`.

No other file needs to change — this is the plugin architecture from the spec.

### Monorepo-style layouts (separate backend/ + frontend/ folders)

If a folder doesn't directly match any detector, the engine falls back to
scanning its immediate subfolders (`backend/`, `frontend/`, `server/`,
`client/`, or whatever they're named) and running full detection on each.
If exactly one subfolder is a JS-ecosystem project and exactly one is a
Python-ecosystem project, they're combined into a single composite result —
same idea as same-folder composite detection, but each command's working
directory is pointed at its own subfolder. This is what lets you select a
parent folder like:
```
sg-insight/
  backend/    (FastAPI)
  frontend/   (React + Vite)
```
and get one project with two start commands, rather than needing to add
`backend/` and `frontend/` as two separate projects. Anything more ambiguous
(no matches, or more than one match of either ecosystem) reports "not
detected" rather than guessing wrong.

## How process management works

`src/main/process/processManager.ts` owns every currently-running project.
`start()` spawns each of a project's `StartCommand`s as a real child process;
`stop()` walks and kills that project's **entire process tree** — not "every
node.exe on the machine" — via `src/main/process/processTree.ts`:

- **Windows:** `taskkill /PID <pid> /T /F` (native tree-kill).
- **POSIX:** walks `ps -eo pid,ppid` to find every descendant of the tracked
  PID and signals each one directly. No external `tree-kill` npm dependency —
  this was written and functionally tested (real spawn + real kill + `pgrep`
  verification) directly in development, so its exact behavior is known
  rather than inherited from a black-box package.

Status transitions: `running` → `stopped` on a clean manual stop;
`running` → `error` if a process exits non-zero unexpectedly (including one
half of a composite project crashing while the other keeps running — the
survivor is never touched). Logs (stdout/stderr/system) stream out as
`LogEvent`s over IPC (`process:log`); status changes stream as
`process:status`. The Phase 2 UI subscribes to both to show a live status
badge and a raw log tail — the full searchable/downloadable Live Logs viewer
from the spec is Phase 5.

## How persistence works (Phase 3)

- **Per-project** (`<project>/.sgstarter/config.json`): created the first time
  a folder is opened — stores the stable `projectId`, detected framework,
  ports, start commands, install steps, and pin/last-run state. Opening the
  same folder again just loads this file; nothing is re-detected or
  re-asked. This is what makes "no setup on subsequent runs" real rather than
  a UI illusion.
- **Global** (`~/.sgstarter/global-config.json`): a lightweight index of every
  registered project (for the dashboard's Pinned/Recent/Search) so it doesn't
  need to open every project's `.sgstarter/` folder just to render the list.
- Starting a project records `lastRunAt` in both places.

## How the dashboard works (Phase 4)

`Dashboard.tsx` lists every registered project as a card (`ProjectCard.tsx`):
framework badge, name, path, pinned star, and a live status dot fed by a
single global `process:status` subscription (not one subscription per card).
Search filters by name or path. Clicking a card calls `openProject()` (no
dialog — it's already registered) and shows `ProjectDetail.tsx`: Start/Stop
plus a live log tail scoped to that project only. "+ Add Project" opens the
native folder picker, runs detection if the folder is new, and registers it.

Framework badges are custom colored initials (e.g. "RV" for React+Vite), not
brand logos — avoids trademark/licensing issues while still giving each
card a distinct visual identity, per the spec's "Project Logo" requirement.

## How logs work (Phase 5)

Every log line from every process is persisted to
`<project>/.sgstarter/logs/<commandId>.log`, plus a shared `system.log` for
lifecycle events (starts, stops, crashes, install progress) from any command.
`LiveLogs.tsx` shows one tab per running command *and* per install step
(so setup output is visible, not just the final dev server output), plus a
System tab — with a client-side search box and a Download button that pulls
the full persisted file through a native Save dialog. Tabs appear
automatically even for buckets not known in advance, so nothing silently
disappears if a detector's install steps change shape later.

## How first-run setup works (Phase 6)

Pressing **Start** now does four things in order, all behind one call:

1. **Check required tools** (`systemChecks.ts`) — only checks tools the
   project's install steps actually use (a pure-frontend project is never
   told it needs Python), plus Git always, per the spec. Missing tools abort
   immediately with a clear error instead of a confusing install failure.
2. **Figure out what's already installed** (`getPendingInstallSteps`) — skips
   `npm install` if `node_modules` exists, skips venv/pip steps if `.venv`
   exists. This is why re-opening a project you already set up (even outside
   SG Starter) doesn't reinstall anything.
3. **Run whatever's left** (`Installer`) — sequentially, aborting on the
   first failure, status goes `installing` → `stopped` (ready) or `error`.
4. **Launch the dev server(s)** via the Phase 2 Process Manager.

I tested this for real in the sandbox: a virtual environment was actually
created on disk and correctly detected as "already done" on a second check;
and a step that genuinely fails (ran `npm install` with no network access)
correctly aborted the remaining steps and reported `error` without silently
continuing.

## Project Health, Quick Actions, and Auto-Update (Phases 7-9)

- **Health** (`healthMetrics.ts`, `projectHealth.ts`, `processTable.ts`): per-process CPU/RAM come from the OS
  process table: `ps` on POSIX, and PowerShell/CIM (`Get-CimInstance Win32_Process`) on Windows, which provides
  working-set memory only (CPU is not available there). No `systeminformation` dependency is used (same
  zero-dependency approach as the Phase 2 process-tree killer). Project size uses `du` on POSIX and a recursive
  folder scan on Windows; disk space uses `df` on POSIX and `wmic logicaldisk` on Windows. `wmic` is no longer
  shipped with recent Windows 11, so disk space may be unavailable there (unverified on Windows).
  Dependency counts are read straight from `package.json`/`requirements.txt`.
  I verified all of this against a real busy process (confirmed non-zero
  CPU%, confirmed it drops to unmeasurable once killed) and real files on
  disk with exact byte counts.
- **Quick Actions** (`quickActions.ts`): Open Folder and Open in Browser use
  Electron's `shell` module directly. Open VS Code/Cursor/Terminal spawn the
  relevant CLI and resolve a clear `{opened:false, error}` rather than
  hanging or throwing if the tool isn't on PATH — verified against both a
  real command and a genuinely nonexistent one. Open GitHub reads the git
  remote and normalizes SSH URLs to https — verified against a real `git
  init` + `git remote add` in the sandbox, including the "no remote at all"
  case.
- **Auto-Update** (`updateChecker.ts`): `npm outdated --json` / `pip list
  --outdated --format=json`, parsed defensively. **This caught a real bug
  during development**: npm's own error JSON on a failed check (e.g. no
  network) parses as valid JSON but isn't outdated-package data — the first
  version of the parser mistook it for a package literally named `"error"`.
  Fixed by validating each entry has string `current`/`latest` fields before
  including it, and re-verified against the same failure. The "Update" button
  reuses the Phase 6 Installer's step-runner with a new `updating` status.

## Port conflict detection

Before launching, Start checks each command's default port with a real
socket bind attempt (`portManager.ts`) and, if it's taken, scans forward for
a free one. The command is then rewritten to actually use it —
`npm run dev -- --port <n>` for Vite/Next (both support `--port`/`-p`), and
`--port <n>` for uvicorn. A system-log line reports the reassignment, and
"Open in Browser" tracks the *actual* port a project ended up on (not just
its static default) so it always opens the right URL. Verified against a
real occupied socket in the sandbox: conflict correctly detected, next free
port correctly found, and the command correctly rewritten — with a
no-conflict case confirmed to leave commands untouched.

## Packaging a real installer

```powershell
npm run package
```

This runs `npm run build` (compiles the renderer and main process into `dist/`)
and then `electron-builder`, which produces a Windows installer at
`release/SG Starter Setup <version>.exe`. Run that installer and it creates
a desktop shortcut plus a Start Menu entry — no more manually running three
terminals every time.

**Why this works reliably even for a double-clicked `.exe`:** the GPU-sandbox
crash fix (`--disable-gpu-sandbox --in-process-gpu`) only worked when passed
as real command-line flags — setting it via `app.commandLine.appendSwitch()`
in code was tested and confirmed **not** sufficient on the machine this was
debugged on. Since a packaged, double-clicked `.exe` has no command-line
flags at all, `src/main/gpuFlags.ts` makes the app check its own `argv` on
startup and, if the flags aren't present, relaunch itself as a new process
with them added — reproducing the exact launch method that was proven to
work, automatically, regardless of how the app was started.

You can customize `productName`, `appId`, and the installer options in
`electron-builder.json`. There's no custom app icon yet (electron-builder's
default is used) — drop a `.ico` file in and add an `"icon"` field under
`"win"` in that config if you want one.

## What's deliberately not built yet

- **Future framework/service support:** Docker, Kubernetes, Ollama/LLM
  servers, Supabase, Firebase, and local databases are called out in the
  original spec as future plugin targets — the plugin architecture from
  Phase 1 supports adding them the same way React/Next/FastAPI/Express were
  added, but none are implemented yet.

## Real bugs found by actually running this on Windows

Everything through the port-conflict-detection phase was only ever verified
in a Linux sandbox. Running it for real on Windows surfaced several genuine
bugs that no amount of sandbox testing could have caught:

- **Build config:** `tsconfig.main.json`'s `outDir` was set to `dist/main`
  while `rootDir` was `src` — TypeScript mirrors the source subfolder
  structure under `outDir`, so the compiled entry point landed at
  `dist/main/main/index.js` instead of the `dist/main/index.js` that
  `package.json`'s `"main"` field pointed to. Fixed by setting `outDir` to
  `dist`.
- **GPU process crash:** Electron's GPU process failed to launch at all on
  this machine (`GPU process launch failed... GPU process isn't usable.
  Goodbye.`), a known class of issue on some Windows setups. Fixed by adding
  `--disable-gpu-sandbox --in-process-gpu` to the `start` script.
- **npm/editor CLIs not found on Windows** (`src/main/utils/platformCommand.ts`):
  `npm`, `npx`, `code`, and `cursor` are installed as `.cmd` wrapper scripts
  on Windows, not `.exe` binaries. Node's `spawn`/`execFileSync` don't resolve
  these the way an interactive shell does, so every place that spawned `npm`
  directly (the Process Manager, the Installer, system tool checks, the
  update checker) or launched an editor (Quick Actions) would silently fail
  on Windows — this is exactly why the Health panel showed "npm: not found"
  even though npm was clearly installed and working. Fixed with a shared
  `resolveCommand()` helper that maps known `.cmd`-based tools to their real
  invocable name on Windows only, applied everywhere those tools are spawned.
- A stray Windows-only silent-crash issue also turned out to be caused by the
  project living under a `Downloads`-nested folder path rather than anything
  in the code — moving the project to a plain path (e.g. `C:\sgstarter`)
  resolved it. Worth keeping projects (this one and ones you add) outside of
  `Downloads` if you hit unexplained silent crashes.
