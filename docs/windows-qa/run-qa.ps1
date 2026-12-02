<#
  Full Windows QA run for SG Starter. Run from the repository root in a normal PowerShell window:
      powershell -ExecutionPolicy Bypass -File docs\windows-qa\run-qa.ps1
  It installs dependencies, runs typecheck, tests, build, the production audit and the real-process smoke test, and writes
  qa-results\<timestamp>\summary.txt plus one log per step. It never touches %USERPROFILE%\.sgstarter or any installed app.
#>
$ErrorActionPreference = "Continue"
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$dir = Join-Path "qa-results" $stamp
New-Item -ItemType Directory -Force $dir | Out-Null
$script:rows = @()

function Step([string]$name, [scriptblock]$cmd, [bool]$stopOnFail = $false, [bool]$info = $false) {
  $log = Join-Path $dir (($name.ToLower() -replace "[^a-z0-9]+", "-") + ".log")
  Write-Host "== $name" -ForegroundColor Cyan
  & $cmd *> $log
  $code = $LASTEXITCODE
  $script:rows += [pscustomobject]@{ Step = $name; Exit = $code; Result = $(if ($code -eq 0) { "PASS" } elseif ($info) { "INFO" } else { "FAIL" }); Log = $log }
  Write-Host ("   {0} (exit {1})" -f $script:rows[-1].Result, $code)
  if ($code -ne 0 -and $stopOnFail -and -not $info) { Write-Host "Stopping: $name failed. See $log" -ForegroundColor Red; Finish; exit 1 }
}
function Finish {
  $lines = @("SG Starter Windows QA  $stamp", "Windows: $([System.Environment]::OSVersion.VersionString)  Node: $(node -v)  npm: $(npm.cmd -v)", "")
  $lines += $script:rows | ForEach-Object { "{0,-34} {1}  (exit {2})" -f $_.Step, $_.Result, $_.Exit }
  $failed = @($script:rows | Where-Object { $_.Result -eq "FAIL" }).Count
  $lines += ""; $lines += $(if ($failed -eq 0) { "OVERALL: all required steps PASS" } else { "OVERALL: $failed required step(s) FAILED" })
  $testLog = Join-Path $dir "tests.log"
  if (Test-Path $testLog) { $lines += ""; $lines += (Select-String -Path $testLog -Pattern "Test Files|^\s+Tests |Skipped|skipped" | ForEach-Object { $_.Line.Trim() }) }
  $lines | Set-Content (Join-Path $dir "summary.txt")
  $lines | ForEach-Object { Write-Host $_ }
  Write-Host "`nSend me $dir\summary.txt and the logs of any FAIL step." -ForegroundColor Yellow
}

Step "npm ci"            { npm.cmd ci } $true
Step "typecheck"         { npm.cmd run typecheck }
Step "tests"             { npm.cmd test }
Step "production build"  { npm.cmd run build } $true
Step "audit production"  { npm.cmd audit --omit=dev }
Step "audit full (info only)" { npm.cmd audit } $false $true
Step "real process smoke" { node docs/windows-qa/process-smoke.js }
Finish
