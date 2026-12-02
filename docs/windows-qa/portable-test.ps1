<# Runs INSIDE Windows Sandbox only. Isolated test of the PORTABLE EXE: seeds 0.2.0-format data, starts the EXE, checks that it
   unpacks, stays running and has a responding window, that it changes none of the seeded data, and saves a screenshot
   (C:\out\portable-window.png) so a blank or black window is visible. Results: C:\out\report.txt (PASS, FAIL, INFO, MANUAL). #>
# SAFETY: this script installs and uninstalls SG Starter and writes into the user profile. It must only ever run inside
# Windows Sandbox (disposable VM, user WDAGUtilityAccount, installers mapped read-only at C:\in, output at C:\out).
if ($env:USERNAME -ne "WDAGUtilityAccount" -or -not (Test-Path "C:\in\SG_Starter_Portable_0.3.0.exe") -or -not (Test-Path "C:\out")) {
  Write-Host "REFUSING TO RUN: this is not Windows Sandbox with the expected C:\in and C:\out folders. Nothing was changed." -ForegroundColor Red
  exit 2
}
$ErrorActionPreference = "Continue"
$report = "C:\out\report.txt"; "" | Set-Content $report
function Report-Line($status, $msg) { $l = "{0,-6} {1}" -f $status, $msg; $l | Add-Content $report; Write-Host $l }
function Hashes($roots) { $h = @{}; foreach ($r in $roots) { if (Test-Path $r) { Get-ChildItem $r -Recurse -File -Force | ForEach-Object { $h[$_.FullName] = (Get-FileHash $_.FullName -Algorithm SHA256).Hash } } }; $h }
function Same($a, $b) { ($a.Count -eq $b.Count) -and (-not ($a.Keys | Where-Object { $b[$_] -ne $a[$_] })) }
function Entries { @(Get-ItemProperty "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*", "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*" -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like "SG Starter*" }) }
function Install($exe) { Start-Process "C:\in\$exe" -ArgumentList "/S", "/allusers" -Wait; Start-Sleep 5 }

$u = $env:USERPROFILE; $sg = Join-Path $u ".sgstarter"; $proj = "C:\projects"
$noBom = New-Object System.Text.UTF8Encoding($false)

# 1. seed 0.2.0-format data: three projects, one pinned, all five settings changed, plus a stand-in for a 0.2.0-started process
$entries = @(); $i = 0
foreach ($name in "win32-react-vite", "win32-fastapi", "win32-express") {
  $fx = Get-Content "C:\in\fixtures\$name.json" -Raw | ConvertFrom-Json
  $dir = Join-Path $proj $fx.scenario; New-Item -ItemType Directory -Force (Join-Path $dir ".sgstarter") | Out-Null
  foreach ($f in $fx.files.PSObject.Properties) { $p = Join-Path $dir $f.Name; New-Item -ItemType Directory -Force (Split-Path $p) | Out-Null; [IO.File]::WriteAllText($p, [string]$f.Value, $noBom) }
  $cfg = $fx.config; $cfg.projectPath = $dir; $cfg.pinned = ($i -eq 0)
  [IO.File]::WriteAllText((Join-Path $dir ".sgstarter\config.json"), ($cfg | ConvertTo-Json -Depth 10), $noBom)
  $entries += [pscustomobject]@{ projectId = $cfg.projectId; projectPath = $dir; projectName = $cfg.projectName; frameworkId = $cfg.frameworkId; displayName = $cfg.displayName; pinned = $cfg.pinned; lastRunAt = $cfg.lastRunAt; createdAt = $cfg.createdAt }
  $i++
}
New-Item -ItemType Directory -Force $sg | Out-Null
$global = [pscustomobject]@{ projects = $entries; settings = [pscustomobject]@{ closeToTray = $true; launchAtLogin = $false; autoStartPinned = $false; autoRestart = $true; notifications = $false } }
[IO.File]::WriteAllText((Join-Path $sg "global-config.json"), ($global | ConvertTo-Json -Depth 10), $noBom)
$standIn = $null
if (Get-Command node -ErrorAction SilentlyContinue) { $standIn = Start-Process node -ArgumentList "-e", "setInterval(()=>{},1000)" -PassThru -WindowStyle Hidden } else { Report-Line "INFO" "node not found in the sandbox: the old-process check is skipped" }
$roots = @($sg, $proj); $base = Hashes $roots
Report-Line "INFO" "seeded $($entries.Count) projects, $($base.Count) files; pinned = $($entries[0].projectName)"


$exe = "C:\in\SG_Starter_Portable_0.3.0.exe"
Report-Line "INFO" "starting the portable EXE (it unpacks itself first; allowing up to 2 minutes)"
$launcher = Start-Process $exe -PassThru
$app = $null
for ($i = 0; $i -lt 60 -and -not $app; $i++) { Start-Sleep 2; $app = Get-Process -Name "SG Starter" -ErrorAction SilentlyContinue | Select-Object -First 1 }
Report-Line $(if ($app) { "PASS" } else { "FAIL" }) "the app process 'SG Starter' appeared"
if (-not $app) { Report-Line "INFO" "nothing started: check the screenshot and Windows Security (Defender may have blocked the unsigned file)"; exit 1 }
Start-Sleep 30
$app.Refresh()
Report-Line $(if (-not $app.HasExited) { "PASS" } else { "FAIL" }) "the app is still running after 30 seconds"
Report-Line $(if ($app.Responding) { "PASS" } else { "FAIL" }) "the app window is responding"
Report-Line $(if ($app.MainWindowHandle -ne 0) { "PASS" } else { "FAIL" }) "the app has a visible main window"
Report-Line $(if (Test-Path "$env:APPDATA\sg-starter") { "PASS" } else { "FAIL" }) "Electron profile folder created at %APPDATA%\sg-starter"
Report-Line $(if (Same $base (Hashes $roots)) { "PASS" } else { "FAIL" }) "starting the app changed no seeded data file (registry, settings, project configs)"
# The screenshot code lives in a script block that is only created after Add-Type has loaded the assemblies, so nothing
# here is resolved when the file loads (and the Sandbox guard above always runs first).
$shot = @'
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
$bmp.Save("C:\out\portable-window.png", [System.Drawing.Imaging.ImageFormat]::Png)
'@
try {
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  & ([scriptblock]::Create($shot))
  Report-Line "INFO" "screenshot saved to C:\out\portable-window.png"
} catch { Report-Line "INFO" "screenshot failed: $_" }
Report-Line "MANUAL" "open the screenshot: the SG Starter window must show 3 projects (not a black or blank window)"
Report-Line "MANUAL" "in the window: Start on a project shows the review dialog (Cancel is the default); the Commands editor opens"
Get-Process -Name "SG Starter" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
if ($launcher -and -not $launcher.HasExited) { Stop-Process -Id $launcher.Id -Force -ErrorAction SilentlyContinue }
Start-Sleep 3
Report-Line $(if (Same $base (Hashes $roots)) { "PASS" } else { "FAIL" }) "after closing the app, all seeded data is still byte-identical"
Report-Line "INFO" "done; close the sandbox when finished (everything inside is discarded)"
