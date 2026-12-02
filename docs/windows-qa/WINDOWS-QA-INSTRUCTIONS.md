# Windows QA runbook (SG Starter 0.3.0, size-optimized build)

Run the steps in order, on your Windows 10/11 PC, one at a time. Stop at the first step that does not give the expected result and send me what the step says to send. Nothing here has been run on Windows by the author: your results are the first Windows evidence.

## Rules that protect your real SG Starter
- **Do NOT double-click the installer or the portable EXE on your own PC** until the Sandbox tests (steps 5 and 6) have passed. Both programs use the same data as your installed app: `%USERPROFILE%\.sgstarter`, `%APPDATA%\sg-starter`, and a per-user "launch at login" registry entry that every packaged start re-applies. Changing folder variables does not isolate the registry. An all-users install is machine-wide (Program Files), so a second Windows user account is NOT isolated either.
- Steps 2 and 3 only read and build the source you extract. The test suite uses temporary home folders (on Linux, the full suite and the smoke test created nothing in a sentinel home folder; that mechanism is the same on Windows but unverified there).
- Windows Sandbox is a disposable VM: its disk, registry and profile are discarded when you close it.

## Files you need and where to put them
| File | Where it comes from | Where to put it |
|---|---|---|
| `sg-starter-0_3_0-qa-ready-r2.zip` + `.sha256` | from me | anywhere, e.g. `C:\Users\<you>\Downloads` |
| Original 0.2.0 installer | your own backup | copied in step 6 only; keep your original untouched |
| `SG_Starter_Portable_0.3.0.exe` (optional) | from me (SHA-256 `aae629f7eb9fe3556e89d3e736e0ed56458fd8546f35866b5b9570192d9f4699`) or built in step 5 | copied in step 5 only |
Prerequisites: Node.js 22 LTS (`node -v` shows v22.x), npm, PowerShell 5.1 or 7, internet for `npm ci`. For steps 5 and 6: Windows 10/11 **Pro, Enterprise or Education** with virtualization and Windows Sandbox enabled (see UPGRADE-TEST-INSTRUCTIONS.md, step 1).

## Step 1: verify and extract into a NEW folder
```powershell
$zip = "$env:USERPROFILE\Downloads\sg-starter-0_3_0-qa-ready-r2.zip"
(Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
Get-Content "$zip.sha256"
Expand-Archive -Path $zip -DestinationPath "C:\Projects\SG-qa-ready-r2"
cd "C:\Projects\SG-qa-ready-r2\sg-starter-0.3.0"
(Select-String -Path src\main\utils\platformCommand.ts -Pattern "isNativeExecutable").Count
(Select-String -Path src\main\process\processTree.ts -Pattern "isKillablePid").Count
```
**Expect:** the two hashes are identical; the last two numbers are `2` and `3`. If not, stop (a half-overwritten folder caused an earlier false failure; always use a folder that does not exist yet).

## Step 2: automated QA (5 to 10 minutes)
```powershell
powershell -ExecutionPolicy Bypass -File docs\windows-qa\run-qa.ps1
```
**Expect:** every required step `PASS` (`npm ci`, typecheck, tests, production build, audit production, real process smoke), `audit full (info only)` shows `INFO`, and the last lines read `OVERALL: all required steps PASS`, `Test Files  59 passed`, `Tests  1076 passed` (on Windows some POSIX-only tests may be skipped; then passed + skipped = 1076 and failed = 0).
It stops at once if `npm ci` or the build fails. Logs: `qa-results\<time>\` (`summary.txt` plus one `.log` per step; the smoke log is `real-process-smoke.log`).
**SEND:** `summary.txt` and the log of any `FAIL` step.

## Step 3: build the unsigned installer (only if step 2 said PASS; 5 to 15 minutes)
```powershell
powershell -ExecutionPolicy Bypass -File docs\windows-qa\build-installer.ps1
```
The script refuses to build unless the newest `qa-results` summary says `OVERALL: all required steps PASS`. It does not install, sign, publish or push anything.
**Expect:** `QA gate OK`, then a report ending `RESULT: installer built and the package checks passed. NOT installed, NOT signed, NOT published.` with seven `PASS` lines (size over 50 MB, not signed, no tests, no source maps, no .env or local data, only adm-zip bundled, only the en-US language pack). Files: `release\SG_Starter_Setup_0.3.0.exe`, `release\SG_Starter_Setup_0.3.0.exe.sha256`, `release\BUILD-REPORT.txt` (it also prints the installer's VersionInfo and signature status; the signature must be `NotSigned`).
**SEND:** `release\BUILD-REPORT.txt` and the installer's SHA-256 line.
If it fails with an error about extracting a "winCodeSign" archive or creating symbolic links, tell me the exact message (not expected: signing and exe editing are disabled).

## Step 4 (optional): build the portable EXE yourself
Skip this if you use the EXE I provided.
```powershell
$env:CSC_IDENTITY_AUTO_DISCOVERY = "false"
npx.cmd electron-builder --win portable --x64 --publish never '-c.portable.artifactName=SG_Starter_Portable_${version}.exe'
(Get-FileHash release\SG_Starter_Portable_0.3.0.exe -Algorithm SHA256).Hash.ToLower()
```
**Expect:** the EXE appears in `release\` after several minutes. A rebuilt EXE will not have the same hash as mine.

## Step 5: portable EXE in Windows Sandbox (about 5 minutes, hands off)
```powershell
New-Item -ItemType Directory C:\SG-portable-test\in, C:\SG-portable-test\out -Force | Out-Null
Copy-Item docs\windows-qa\portable-test.ps1 C:\SG-portable-test\in\
Copy-Item src\main\config\__tests__\fixtures\legacy-0.2.0 C:\SG-portable-test\in\fixtures -Recurse
Copy-Item "<path to>\SG_Starter_Portable_0.3.0.exe" C:\SG-portable-test\in\
Get-ChildItem C:\SG-portable-test\in -Recurse | Unblock-File
Start-Process docs\windows-qa\portable-test.wsb
```
Wait until `C:\SG-portable-test\out\report.txt` contains a line starting `INFO   done`, then:
```powershell
Get-Content C:\SG-portable-test\out\report.txt
```
**Expect:** no `FAIL`. `PASS` for: the `SG Starter` process appeared, still running after 30 seconds, window responding, a main window exists, the profile folder was created, no seeded data changed, data still identical after closing. Open `C:\SG-portable-test\out\portable-window.png`: it must show the SG Starter window with 3 projects, not a black or blank window.
**SEND:** `report.txt` and `portable-window.png`. Close the Sandbox window afterwards.

## Step 6: 0.2.0 -> 0.3.0 upgrade in Windows Sandbox
Follow `docs\windows-qa\UPGRADE-TEST-INSTRUCTIONS.md` with your 0.2.0 installer and `release\SG_Starter_Setup_0.3.0.exe`. **SEND:** `C:\SG-upgrade-test\out\report.txt` and your yes/no list.

## Step 7: the app and the Commands editor on a throwaway project (optional, about 10 minutes)
This runs the UNPACKAGED app from source, so it does not touch the "launch at login" registry entry (that is only applied by packaged builds). It points the app's home folder and Chromium profile at a throwaway folder (`USERPROFILE` is what Node uses for the home folder on Windows; `--user-data-dir` is Chromium's profile switch; both are documented behaviours that have not been tested here), and it checks that your real data is untouched. Do it in the same PowerShell window from the extracted source folder:
```powershell
$realHome = [Environment]::GetFolderPath("UserProfile")                       # remember the REAL home before changing anything
$realCfg = Join-Path $realHome ".sgstarter\global-config.json"
$before = if (Test-Path $realCfg) { (Get-FileHash $realCfg).Hash } else { "absent" }
$iso = "C:\sg-iso"; New-Item -ItemType Directory -Force "$iso\home", "$iso\userdata", "$iso\projects\broken-app\.sgstarter" | Out-Null
npm.cmd run build
$fx = Get-Content src\main\config\__tests__\fixtures\legacy-0.2.0\win32-react-vite.json -Raw | ConvertFrom-Json
$dir = "$iso\projects\broken-app"
foreach ($f in $fx.files.PSObject.Properties) { Set-Content "$dir\$($f.Name)" -Value $f.Value -Encoding ASCII }
$cfg = $fx.config; $cfg.projectPath = $dir; $cfg.startCommands[0].args = "run dev"     # break it on purpose: args must be a list
$cfg | ConvertTo-Json -Depth 10 | Set-Content "$dir\.sgstarter\config.json" -Encoding ASCII
$env:USERPROFILE = "$iso\home"                                               # affects this PowerShell window only
npx.cmd electron . --user-data-dir="$iso\userdata"
```
In the app window: (1) Add project, choose `C:\sg-iso\projects\broken-app`, confirm. **Expect:** it is added. (2) Press Start. **Expect:** an error saying the project config has invalid start commands, ending with "Open Commands to repair it"; nothing runs. (3) Open Commands. **Expect:** the editor opens and shows `npm run dev`; Save without changes gives no error. (4) Press Start. **Expect:** the native review dialog (Cancel is the default); press Cancel; nothing starts and the project keeps its name and pin.
Close the app, then check that your real data did not change:
```powershell
$env:USERPROFILE = $realHome
$after = if (Test-Path $realCfg) { (Get-FileHash $realCfg).Hash } else { "absent" }
"real global-config.json unchanged: " + ($before -eq $after)
```
**Expect:** `real global-config.json unchanged: True`. **SEND:** yes/no for each of the four expectations and that last line. If the last line says False, stop and tell me; do not repeat the step.

## Collect everything to send
```powershell
$dest = "$env:USERPROFILE\Desktop\sg-qa-results.zip"
$items = @("qa-results", "release\BUILD-REPORT.txt", "C:\SG-portable-test\out", "C:\SG-upgrade-test\out") | Where-Object { Test-Path $_ }
Compress-Archive -Path $items -DestinationPath $dest -Force
```
The files contain only test data and your folder names (for example `C:\Projects\...`). They never contain your real `.sgstarter` data.

## What is still open after all steps pass
Code signing (SmartScreen will warn), the CI workflow (never run), 17 development-tool advisories, and a LICENSE decision. Version stays 0.3.0 until you and I agree the results are good.
