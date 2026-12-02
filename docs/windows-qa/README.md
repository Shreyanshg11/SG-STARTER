# Windows QA tooling (not shipped in the installer)

| File | Purpose |
|---|---|
| `run-qa.ps1` | One command: `npm ci`, typecheck, tests, build, production + full audit, real-process smoke test. Writes `qa-results\<time>\summary.txt`. |
| `process-smoke.js` | Real launch/stop/taskkill/orphan/junction checks against the built code. Also runs on Linux/macOS. |
| `upgrade-test.wsb`, `upgrade-test.ps1` | Isolated 0.2.0 -> 0.3.0 upgrade, uninstall and reinstall test inside Windows Sandbox (refuses to run anywhere else). |
| `build-installer.ps1` | Builds the UNSIGNED NSIS installer only after a passing QA run, then audits the package and writes a report. |
| `portable-test.ps1`, `portable-test.wsb` | Isolated test of the portable EXE inside Windows Sandbox (screenshot included; refuses to run elsewhere). |
| `WINDOWS-QA-INSTRUCTIONS.md` | The exact runbook, in order, with expected results and what to send. |
| `UPGRADE-TEST-INSTRUCTIONS.md` | Step-by-step isolated upgrade test with prerequisites and safety notes. |

## Upgrade test setup (host)
Windows Sandbox needs Windows 10/11 Pro or Enterprise with the feature enabled
(`Enable-WindowsOptionalFeature -Online -FeatureName Containers-DisposableClientVM`, then reboot).
```powershell
New-Item -ItemType Directory C:\SG-upgrade-test\in, C:\SG-upgrade-test\out -Force | Out-Null
Copy-Item docs\windows-qa\upgrade-test.ps1 C:\SG-upgrade-test\in\
Copy-Item src\main\config\__tests__\fixtures\legacy-0.2.0 C:\SG-upgrade-test\in\fixtures -Recurse
Copy-Item <path>\SG_Starter_Setup_0.2.0.exe, <path>\SG_Starter_Setup_0.3.0.exe C:\SG-upgrade-test\in\
# the sandbox needs Node only for the "old process" stand-in; the test skips that check if node is missing
Start-Process docs\windows-qa\upgrade-test.wsb
```
The report appears in `C:\SG-upgrade-test\out\report.txt`. Nothing in the sandbox can reach your real profile or installation.
The scripts parse cleanly with the real PowerShell parser and were executed under PowerShell 7 on Linux (run-qa.ps1 fully; the Sandbox script's guard, seeding and helpers). They have NOT been run on Windows.
