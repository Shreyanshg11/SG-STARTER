# SG Starter 0.3.0 release notes

## Status: release candidate, not yet verified on Windows
Source, tests and the production renderer are verified on Linux (Electron 45, headless). The Windows installer, in-place upgrade from 0.2.0, tray and Windows process handling still need verification on a real machine.

## Changes since 0.2.0
- Project trust model with command/manifest/lockfile fingerprints and restricted installs.
- Frontend + backend composite projects, independent services, automatic ports and URL sync, orphan detection.
- Health, updates (approved projects only), tunnels, environment editor, setup wizard.
- Electron 45 (was 31); `adm-zip` 0.6.1 and `systeminformation` 5.33.23 (all production advisories closed: `npm audit --omit=dev` reports 0).

## Stabilization fixes
- Window showed a blank screen when started from source (dev-server path) or when one saved project lacked a framework field; both fixed, and render errors now show a recoverable message.
- Unapproved update/check commands could run in any folder: now gated like Start.
- A corrupt config was silently replaced by an empty one on the next write: now backed up first, and writes are atomic.
- Tunnels survived app quit; processes ignoring SIGTERM survived quit; git URLs ending in `..` escaped the repos folder.
- ANSI escape codes no longer appear in logs; log files are capped (5 MB, one rotated copy).
- Compiled tests are no longer packaged.

## Known advisories (build tooling only, not shipped)
`npm audit` still reports advisories in electron-builder 24 (tar, app-builder-lib), vitest 2 (tinypool), vite/esbuild dev server. Upgrading these is a major-version change that needs a Windows packaging check; tracked for the next release.
