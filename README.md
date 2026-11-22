# SG Starter

A Windows desktop app that finds your local dev projects, installs what they need and starts, stops and monitors
them from one dashboard, with a trust model so a project you just downloaded cannot run anything until you approve it.

## Features
- **Detects projects** and builds start commands: React/Vite, Vite, Vue, Svelte/SvelteKit, Angular, Next.js, Nuxt, NestJS, Express, plain Node scripts, FastAPI, Flask, Django, Streamlit, Gradio, Python scripts, Laravel, Rails, Go, Rust, Spring Boot/JVM, ASP.NET, Docker/Compose.
- **Frontend + backend projects** (for example React + FastAPI) run as one project with independent service controls.
- **Dependency setup**: shows what is missing, installs it, explains failures and lets you retry.
- **Ports**: picks free ports automatically, keeps frontend and backend URLs in sync, shows who owns a port. Nothing is ever killed just to free a port.
- **Processes**: start, stop, restart, whole-tree termination, orphan detection after a crash, clean shutdown on quit.
- **Logs** per service (ANSI colors removed, size capped), health checks, CPU/RAM, update checks, system tray, pinned projects.

## Install
Download `SG_Starter_Setup_0.3.0.exe` from the Releases page and run it. Installing over an existing SG Starter keeps your data in `%USERPROFILE%\.sgstarter`.
The installer is **not code-signed yet**, so Windows SmartScreen will warn ("More info" > "Run anyway").

## Build from source
```powershell
npm ci
npm run typecheck
npm test
npm run build
npm start                 # runs the built window
npm run package           # Windows installer in release\
```
Live reload: set `SG_STARTER_DEV=1`, run `npm run dev`, then `npm start` (the dev window needs a relaxed CSP and is not production-tested).

## Security model
- Every project needs a one-time review. The approval covers the exact commands, scripts, manifests, lockfiles and existing environments; any change asks again.
- Dependency installs run restricted (`--ignore-scripts`, binary wheels only) unless you approve install scripts.
- Only registered project folders are acted on; paths are checked against traversal, symlinks and junctions.
- The window is sandboxed with context isolation, a strict CSP, no remote navigation and no permissions. The renderer never receives secrets: `.env` values are masked.
- SG Starter only terminates processes it started or can prove it owns.

Details: [docs/SECURITY.md](docs/SECURITY.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), developer notes in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Known limitations
- Windows behaviour (installer, upgrade, tray, junctions, `taskkill`) has not yet been verified on real Windows machines; see RELEASE_NOTES.md.
- No code signing; no lint configuration (TypeScript strict checks only).
- Some build-tool dependencies (electron-builder 24, vitest 2) have advisories that do not ship in the app.
- Screenshots are not included yet.

## License
See the repository for license information.
