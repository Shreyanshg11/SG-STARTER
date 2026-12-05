# SG Starter 0.3.0 release notes

## Status: release candidate - NOT released
Automated checks pass: typecheck, production build and `npm audit --omit=dev` (0 vulnerabilities); the post-cleanup suite of 1085 tests passes on Linux. The previous Windows QA run (before the portable tooling was removed) gave 1061 passed, 30 skipped and 0 failed (POSIX-only and symlink tests skip there), and its real-process smoke test passed; it has not been re-run on the cleaned code. The CI installer artifact was built and its SHA-256 verified, and a Windows Defender scan reported no detections.
**Still pending (needs an isolated Windows VM):** fresh install, in-place upgrade from 0.2.0 and uninstall/reinstall of the NSIS installer, plus manual checks of the tray, orphan banner and Commands editor flow. The installer is unsigned and has not been installed or launched. Do not publish a release until these pass.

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
- A UNC (network) project path cannot be the working folder of "Open Terminal" (a `cmd.exe` limitation).

See CHANGELOG.md for the full list of changes.
