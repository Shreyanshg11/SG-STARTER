# Isolated 0.2.0 -> 0.3.0 upgrade test (Windows Sandbox)

**Safety first.** The installer is machine-wide when installed for "all users" (`C:\Program Files\SG Starter` and a machine-wide uninstall entry). **Do not test on a second Windows user account or on your normal PC: an all-users install there would upgrade your REAL installation, and the app also re-applies a per-user "launch at login" registry entry on every packaged start.** Use Windows Sandbox (a disposable VM) or a separate virtual machine. `upgrade-test.ps1` refuses to run unless it is inside Windows Sandbox (user `WDAGUtilityAccount`, folders `C:\in` and `C:\out` present).

## Prerequisites
- Windows 10/11 **Pro, Enterprise or Education** (Windows Home has no Windows Sandbox), hardware virtualization enabled, about 4 GB free RAM and 5 GB disk.
- The original 0.2.0 installer file, and the 0.3.0 installer built on Windows with `npm run package` (or by the CI `installer` job). **Rename them exactly:** `SG_Starter_Setup_0.2.0.exe` and `SG_Starter_Setup_0.3.0.exe`.
- This source folder (for `docs\windows-qa` and the fixtures).
- Assumption not verified here: Windows Sandbox runs the logon command with administrator rights (needed for the silent all-users install). If the installs fail, the report says so on the first lines.
- Node.js inside the sandbox is NOT required (it is not installed there). Without it only the "old process" check is skipped.

## Step 1: enable Windows Sandbox (once; reboots the PC)
Run in an administrator PowerShell:
```powershell
Enable-WindowsOptionalFeature -Online -FeatureName "Containers-DisposableClientVM" -All
Restart-Computer
```

## Step 2: prepare the two folders on the host
From the source folder `sg-starter-0.3.0`:
```powershell
New-Item -ItemType Directory C:\SG-upgrade-test\in, C:\SG-upgrade-test\out -Force | Out-Null
Copy-Item docs\windows-qa\upgrade-test.ps1 C:\SG-upgrade-test\in\
Copy-Item src\main\config\__tests__\fixtures\legacy-0.2.0 C:\SG-upgrade-test\in\fixtures -Recurse
Copy-Item "<path>\SG_Starter_Setup_0.2.0.exe", "<path>\SG_Starter_Setup_0.3.0.exe" C:\SG-upgrade-test\in\
Get-ChildItem C:\SG-upgrade-test\in -Recurse | Unblock-File      # removes the download mark so SmartScreen cannot interrupt the silent install
Get-ChildItem C:\SG-upgrade-test\in
```
**Expect:** the listing shows `fixtures`, `SG_Starter_Setup_0.2.0.exe`, `SG_Starter_Setup_0.3.0.exe`, `upgrade-test.ps1`.

## Step 3: run the test (about 5 to 10 minutes, hands off)
```powershell
Start-Process docs\windows-qa\upgrade-test.wsb
```
A Sandbox window opens (it is offline) and the script runs by itself: it seeds data exactly as 0.2.0 wrote it, installs 0.2.0, installs 0.3.0 over it, starts the app for 25 seconds, uninstalls, reinstalls, and compares file hashes after every step. Do not close the Sandbox until a line starting with `INFO   done` appears in `C:\SG-upgrade-test\out\report.txt` on the host.

## Step 4: read the report (host)
```powershell
Get-Content C:\SG-upgrade-test\out\report.txt
```
Every line is `PASS`, `FAIL`, `INFO` or `MANUAL`. **Expect no FAIL.** Key lines: exactly one "SG Starter" uninstall entry after the upgrade; version 0.3.0; same install location; "installer left .sgstarter and all project files byte-identical"; app starts; "starting the app alone changed no data file"; uninstall and reinstall delete nothing.

## Step 5: the MANUAL lines (inside the Sandbox, before you close it)
The script leaves the final reinstalled app in place. Start SG Starter from the Start menu and check: three projects are listed with the pinned star on the first; Settings show closeToTray and autoRestart on, the others off; pressing Start on a project shows the review dialog with Cancel as the default; after approving one project it starts; the Commands editor opens for each project. Write down yes/no for each.

## Step 6: clean up and send results
Close the Sandbox window (everything inside is discarded). Then on the host: `Remove-Item C:\SG-upgrade-test -Recurse` when you no longer need it.
**SEND:** `C:\SG-upgrade-test\out\report.txt` and your yes/no list from Step 5.

## What this test does not cover
Real 0.2.0 user data (the seeded data comes from the real 0.2.0 code but is not yours); the per-user install scope (the script uses all users, like your existing install; run it again after editing `/allusers` to `/currentuser` if you also need that); processes started by a real 0.2.0 session (a stand-in Node process is used when Node is available); code signing and SmartScreen.
