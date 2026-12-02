# Changelog

All notable changes to SG Starter. Format follows Keep a Changelog; versions follow SemVer.

## [0.3.0] - unreleased (release candidate)
Not released: Windows installer, upgrade and process behaviour still await verification on real Windows (see RELEASE_NOTES.md).

### Added
- Project trust model: one-time native review of the exact commands, scripts, manifests, lockfiles and existing environments; any change asks again.
- Frontend + backend (composite) projects with independent service controls, automatic port allocation and URL sync, port monitor.
- Process ownership tracking (`running.json`), orphan detection with start-time verification, whole-tree termination, clean shutdown.
- Restricted dependency installs (`--ignore-scripts`, binary wheels only) unless install scripts are approved; failure classification and retry.
- Dependency update check/run for approved projects only; tunnels; environment editor; setup wizard; health checks; tray and pinned auto-start.
- Error boundary and load-failure dialog instead of a blank window.
- Windows QA tooling in `docs/windows-qa`: full QA runner, real-process smoke test, isolated Sandbox upgrade test (refuses to run outside Windows Sandbox), gated installer build script, isolated portable-EXE test, step-by-step instructions. Parsed with the real PowerShell parser and run under PowerShell 7 on Linux; not yet run on Windows.

### Changed
- Electron 31 -> 45.4.1; `adm-zip` 0.6.1 (shipped dependencies report 0 vulnerabilities).
- Windows: an explicit `.exe`/`.com` runs directly with no shell; `.cmd`/`.bat` shims and bare names keep strict quoting and refuse unsafe characters. Python probes try `python` before the Microsoft Store `python3` stub.
- Open Terminal on Windows uses the project folder as working directory instead of a quoted command string.
- Start errors for an invalid config now say how to repair it.
- Installer package excludes compiled tests and your own source maps.
- Smaller package: removed three dependencies the app never loads (`electron-store`, `get-port`, `systeminformation`) and bundled vendor source maps (`app.asar` 3.8 MB -> 0.7 MB); only the `en-US` Chromium language pack is shipped (the app's own UI is English-only), about 49 MB less uncompressed. Electron's own runtime files are untouched.

### Fixed
- Blank window when started from source (dev-server path) and when one saved project lacked a framework field.
- Unapproved update commands could run in any folder; update checks ran project programs without approval.
- A corrupt `global-config.json` was silently replaced by an empty one on the next write: now backed up first; writes are atomic with a short retry for transient Windows file locks.
- UTF-8 BOM (Notepad/PowerShell) made config files unreadable.
- The Commands editor threw on a config with the wrong shape, so such a project could not be repaired; it now opens, keeps project id, pin, dates and unknown fields, and validates before saving.
- `gateProjectStart` throws on an invalid shape: it now refuses it.
- Tunnels and processes that ignore SIGTERM survived app quit; git URLs ending in `..` escaped the repos folder.
- ANSI escape codes in logs; log files are capped at 5 MB with one rotated copy.
- ZIP import: limits on entries and size, Windows-unsafe entry names skipped.
- PID safety: `running.json` and `record()` reject PID 0, 1, negative, fractional and out-of-range values; `killProcessTree` validates every PID itself (Windows additionally refuses 2-4).

### Security
- Production dependencies: 0 known vulnerabilities (`npm audit --omit=dev`). 17 advisories remain in build/test tooling (electron-builder 24, vitest 2, vite/esbuild dev server); none ship in the app.
- CI workflow token limited to `contents: read`.
