# SG Starter architecture

SG Starter is an Electron + React + TypeScript desktop app. It spawns and supervises other projects' dev servers, so
Node's `child_process` ecosystem was a better fit than Tauri for process trees, `npm`/`pip`/`docker` orchestration
and per-process metrics (`systeminformation`).

## Overview
```
Electron main process (src/main)               Renderer (src/renderer, React)
  detection   framework detectors + engine       dashboard, project views, settings
  config      registry, settings, project config logs, ports, health and setup views
  security    trust review, fingerprints, policy
  process     spawn, stop, process tree, orphans
  ports       port allocation and env sync
  health      health checks and metrics
  logs        capped, redacted per service logs
  setup       dependency checks and installs
  actions     quick actions
  archive     ZIP handling
  extras      optional helpers (for example tunnels)
  ipc*        typed IPC exposed through contextBridge
```
Shared types and helpers (ANSI stripping, env masking) live in `src/shared`.

## Detection
Each framework has its own detector in `src/main/detection/detectors`. The engine runs them against a project folder
and picks the best match. Composite detection combines a frontend and a backend (for example React + FastAPI) into one
project with independent services. Detection only reads files; it never runs anything. Tests live in
`src/main/detection/__tests__`.

## Process management
- Launched PIDs are recorded in `~/.sgstarter/running.json`.
- Stop walks the process tree of that project's own processes only. There is no blanket kill of `node` or `python`.
- After a crash, a leftover is reported only if the PID is alive and its OS start time matches the recorded launch.
- A single-instance lock prevents two windows from competing over ports and processes.

## Ports
All services of a project are allocated together. A configured port is kept if free, otherwise the next free port is
used. Frontend URLs are kept in sync with the backend's real port. Nothing is killed to free a port.

## Data layout
```
~/.sgstarter/
  global-config.json     registered projects, trust approvals, settings
  running.json           launched PIDs for orphan detection
<project>/.sgstarter/
  config.json            detected framework, commands, ports
  logs/                  per service logs (size capped)
```
The window's own profile is stored in `%APPDATA%\sg-starter`.

## Security
Project folders are untrusted input. See [SECURITY.md](SECURITY.md) for the trust model, install restrictions, path
checks, window hardening and the IPC audit.

## Adding a framework
Add a detector file in `src/main/detection/detectors`, register it with the engine and add a test beside the existing
ones in `src/main/detection/__tests__`.

## Build, test and release
See [DEVELOPMENT.md](DEVELOPMENT.md), [DEPLOYMENT.md](DEPLOYMENT.md) and [windows-qa/README.md](windows-qa/README.md).
