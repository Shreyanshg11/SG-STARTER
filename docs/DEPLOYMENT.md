# Deployment: from this source to a GitHub release

Do not run any of this until the Windows checks in `docs/windows-qa` have passed and you approve the release.
Status: automated Windows QA has passed. Fresh-install, upgrade and uninstall testing in an isolated Windows VM is still pending and must pass first. No tag has been pushed and no release has been published.

## 1. Verify on Windows
```powershell
powershell -ExecutionPolicy Bypass -File docs\windows-qa\run-qa.ps1      # expect every step PASS
# isolated upgrade test: docs\windows-qa\README.md (Windows Sandbox)
```

## 2. Build the installer (on Windows, or via the CI "installer" job)
```powershell
npm.cmd ci
if ($LASTEXITCODE -ne 0) { throw "npm ci failed" }
$env:CSC_IDENTITY_AUTO_DISCOVERY = "false"      # unsigned
npm.cmd run package -- --win nsis --x64 --publish never
if ($LASTEXITCODE -ne 0) { throw "package failed" }
Get-FileHash release\SG_Starter_Setup_0.3.0.exe -Algorithm SHA256 | Format-List
```

## 3. Commit, tag, push (first time)
```powershell
git init -b main
git add -A
git status --short                       # review: no node_modules, dist, release, .env, *.bak
git commit -m "SG Starter 0.3.0"
git remote add origin https://github.com/Shreyanshg11/SG-STARTER.git
git push -u origin main                  # CI (.github/workflows/ci.yml) runs on windows-latest
```
Wait for CI to pass, then:
```powershell
git tag -a v0.3.0 -m "SG Starter 0.3.0"
git push origin v0.3.0                   # the tag also triggers the CI installer job (artifact: SG_Starter_Setup)
```

## 4. Create the draft release (GitHub CLI) and attach assets
```powershell
"$((Get-FileHash release\SG_Starter_Setup_0.3.0.exe -Algorithm SHA256).Hash.ToLower())  SG_Starter_Setup_0.3.0.exe" | Set-Content release\SG_Starter_Setup_0.3.0.exe.sha256 -Encoding ascii
gh release create v0.3.0 --draft --title "SG Starter 0.3.0" --notes-file RELEASE_NOTES.md `
  release\SG_Starter_Setup_0.3.0.exe release\SG_Starter_Setup_0.3.0.exe.sha256
# review the draft in the browser, then publish it there
```
Release assets: the installer `.exe`, its `.sha256`, and (optionally) the source ZIP with its `.sha256`.

## 5. Unsigned installer
SmartScreen will warn (see RELEASE_NOTES.md). Do not describe the installer as signed.
