# SG Starter 0.3.0 release notes

## Status: release candidate - NOT released
Verified on Linux (full test suite, typecheck, production build, production audit, packaged app contents, reproducible build).
**Not yet verified on real Windows:** the NSIS installer, in-place upgrade from 0.2.0, uninstall/reinstall, tray, real `taskkill`/orphan handling, junction protection and the Commands editor flow. Tools to verify them are in `docs/windows-qa`.

## Upgrading from 0.2.0
- Run the installer over the existing one with the **same scope and folder** (all users = `C:\Program Files\SG Starter`; per user = `%LOCALAPPDATA%\Programs\SG Starter`). Choosing the other scope would create a second installation.
- Your data is stored outside the install folder and is not touched by the installer: `%USERPROFILE%\.sgstarter` (registry, settings, trust, extracted ZIPs), each project's `.sgstarter\config.json`, and `%APPDATA%\sg-starter` (Electron profile).
- Back up `%USERPROFILE%\.sgstarter` and `%APPDATA%\sg-starter` first. Do not run 0.2.0 again after 0.3.0 has used the same profile.
- Every project shows **Needs review** the first time: approve its commands in the review dialog before Start. This is expected.
- Close SG Starter fully before installing. Servers started by 0.2.0 keep running and are not managed by 0.3.0; stop them yourself.

## Unsigned installer and Windows SmartScreen
The installer is **not code-signed**. Windows Defender SmartScreen shows "Windows protected your PC": choose **More info > Run anyway** after confirming the SHA-256 checksum published with the release. Signing needs a purchased code-signing certificate (an EV certificate or Azure Trusted Signing builds reputation fastest); the build is not configured for signing and nothing here claims it is.

## Known limitations
- The packaged `SG Starter.exe` has no embedded icon or version resource (`signAndEditExecutable: false`); shortcuts use the installer icon.
- No lint configuration (TypeScript strict checks only).
- Development-only advisories remain in electron-builder 24, vitest 2 and the vite/esbuild dev server (17 in total); production dependencies report 0.
- Dev live-reload mode (`SG_STARTER_DEV=1`) is not production-tested and likely needs a relaxed CSP.
- Only the `en-US` Chromium language pack is bundled: Chromium's own built-in strings (for example the right-click menu) are always English. The app's own text was already English-only.
- The portable EXE is a self-extracting file: it unpacks to a temporary folder on every launch (slower start), adds no shortcuts and has no uninstaller. It is not an upgrade of an installed copy and uses the same data folders. Built but never launched on Windows.
- A UNC (network) project path cannot be the working folder of "Open Terminal" (a `cmd.exe` limitation).

See CHANGELOG.md for the full list of changes.
