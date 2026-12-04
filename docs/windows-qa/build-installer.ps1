<#
  Builds the UNSIGNED NSIS installer, but ONLY if the newest QA run passed. Run from the repository root, after run-qa.ps1:
      powershell -ExecutionPolicy Bypass -File docs\windows-qa\build-installer.ps1
  It does not install anything, does not sign, publish or push, and never touches %USERPROFILE%\.sgstarter or an
  installed SG Starter. Output: release\SG_Starter_Setup_<version>.exe, a .sha256 file and release\BUILD-REPORT.txt
#>
param([string]$QaDir = "qa-results")
$ErrorActionPreference = "Stop"
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$exeName = "SG_Starter_Setup_$version.exe"

# 1. gate: the newest QA run must have passed
$latest = Get-ChildItem -Path $QaDir -Directory -ErrorAction SilentlyContinue | Sort-Object Name | Select-Object -Last 1
if (-not $latest) { throw "No QA results found in '$QaDir'. Run docs\windows-qa\run-qa.ps1 first. Not building." }
$summary = Join-Path $latest.FullName "summary.txt"
if (-not (Test-Path $summary) -or -not (Select-String -Path $summary -Pattern "^OVERALL: all required steps PASS" -Quiet)) {
  throw "The newest QA run ($($latest.Name)) did not pass. Fix the failures and run run-qa.ps1 again. Not building."
}
Write-Host "QA gate OK: $($latest.FullName)" -ForegroundColor Green

# 2. build (unsigned: no certificate is configured, none is looked for)
# Old or partial installers must never be mistaken for the result of this run.
function Remove-InstallerFiles { Get-ChildItem -Path "release" -Filter "SG_Starter_Setup_*" -File -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue }
Remove-InstallerFiles
$env:CSC_IDENTITY_AUTO_DISCOVERY = "false"
Write-Host "Building the unsigned installer. This takes several minutes..." -ForegroundColor Cyan
npm.cmd run package -- --win nsis --x64 --publish never
if ($LASTEXITCODE -ne 0) { Remove-InstallerFiles; throw "npm run package failed (exit $LASTEXITCODE). Any partial installer file was deleted; there is NO installer from this run." }

# 3. facts about the result
$exe = Join-Path "release" $exeName
if (-not (Test-Path $exe)) { throw "Expected installer not found: $exe" }
$item = Get-Item $exe
$hash = (Get-FileHash $exe -Algorithm SHA256).Hash.ToLower()
"$hash  $exeName" | Set-Content "$exe.sha256" -Encoding ascii
$vi = $item.VersionInfo
$sig = "unknown"
try { $sig = [string](Get-AuthenticodeSignature $exe).Status } catch { }

# 4. audit the packaged app (the installer wraps release\win-unpacked)
$unpacked = Join-Path "release" "win-unpacked"
$asar = Join-Path (Join-Path $unpacked "resources") "app.asar"
if (-not (Test-Path $asar)) { throw "app.asar not found at $asar" }
$list = @(npx.cmd --no-install asar list $asar)
# An unreadable archive must FAIL the audit, never pass it with empty counts.
if ($LASTEXITCODE -ne 0 -or $list.Count -lt 10 -or -not ($list | Where-Object { $_ -match "dist[\\/]main[\\/]index\.js$" })) { throw "Could not read the package contents of $asar (asar list exit $LASTEXITCODE, $($list.Count) entries)" }
$tests = @($list | Where-Object { $_ -match "__tests__|\.test\.js|fixtures" }).Count
$maps = @($list | Where-Object { $_ -match "\.map$" }).Count
$private = @($list | Where-Object { $_ -match "[\\/]\.env|global-config\.json|running\.json|\.pem$|\.key$" }).Count
$pkgs = @($list | Where-Object { $_ -match "^[\\/]node_modules[\\/][^\\/]+" } | ForEach-Object { ($_ -split "[\\/]")[2] } | Sort-Object -Unique)
$locales = @(Get-ChildItem (Join-Path $unpacked "locales") -Filter "*.pak" -ErrorAction SilentlyContinue).Count

$checks = @(
  @{ Name = "installer file exists and is larger than 50 MB"; Ok = ($item.Length -gt 50MB) },
  @{ Name = "installer is NOT signed (expected: nothing is configured for signing)"; Ok = ($sig -ne "Valid") },
  @{ Name = "no test or fixture files inside app.asar"; Ok = ($tests -eq 0) },
  @{ Name = "no source maps inside app.asar"; Ok = ($maps -eq 0) },
  @{ Name = "no .env, key or local-data files inside app.asar"; Ok = ($private -eq 0) },
  @{ Name = "only adm-zip is bundled from node_modules (found: $($pkgs -join ', '))"; Ok = (($pkgs -join ",") -eq "adm-zip") },
  @{ Name = "only the en-US language pack is bundled ($locales found)"; Ok = ($locales -eq 1) }
)
$lines = @("SG Starter installer build report  $(Get-Date -Format s)", "version: $version", "file: $exe", "size: $($item.Length) bytes", "sha256: $hash",
  "VersionInfo: ProductName='$($vi.ProductName)' FileVersion='$($vi.FileVersion)' ProductVersion='$($vi.ProductVersion)' Company='$($vi.CompanyName)'",
  "signature status: $sig", "QA run used as gate: $($latest.Name)", "")
foreach ($c in $checks) { $lines += ("{0}  {1}" -f $(if ($c.Ok) { "PASS" } else { "FAIL" }), $c.Name) }
$failed = @($checks | Where-Object { -not $_.Ok }).Count
$lines += ""; $lines += $(if ($failed -eq 0) { "RESULT: installer built and the package checks passed. NOT installed, NOT signed, NOT published." } else { "RESULT: $failed package check(s) FAILED." })
$lines | Set-Content "release\BUILD-REPORT.txt"
$lines | ForEach-Object { Write-Host $_ }
Write-Host "`nNext: run the upgrade test inside Windows Sandbox (UPGRADE-TEST-INSTRUCTIONS.md). Do not run the installer on your own PC." -ForegroundColor Yellow
if ($failed -ne 0) { exit 1 }
