import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";

// Static checks on the Windows QA tooling. They cannot prove the scripts work on Windows; they pin the mistakes that were
// actually found in review (a helper named like a built-in alias, a missing sandbox guard) so they cannot come back.
const dir = path.resolve(__dirname, "../../../docs/windows-qa");
const read = (f: string) => fs.readFileSync(path.join(dir, f), "utf-8");
const scripts = ["run-qa.ps1", "upgrade-test.ps1", "build-installer.ps1", "portable-test.ps1"];
const sandboxScripts = ["upgrade-test.ps1", "portable-test.ps1"];

/** Built-in aliases of Windows PowerShell 5.1 / 7 that a user-defined function would silently lose to (aliases win over functions). */
const ALIASES = new Set(["r", "h", "history", "ls", "dir", "cd", "cp", "copy", "mv", "move", "rm", "del", "ri", "rd", "md", "cat", "type", "echo", "write", "ps", "kill", "sleep", "start", "sort", "select", "where", "foreach", "group", "measure", "diff", "fc", "fl", "ft", "fw", "gc", "gci", "gcm", "gi", "gl", "gm", "gp", "gps", "gu", "gv", "gwmi", "ii", "iex", "iwr", "irm", "ni", "nv", "oh", "popd", "pushd", "pwd", "rv", "sal", "saps", "sc", "set", "si", "sl", "sp", "spps", "sv", "tee", "man", "clear", "cls", "compare", "curl", "wget", "tee", "ac", "cvpa", "epal", "epcsv", "ogv", "rni", "rvpa", "sasv", "shcm", "spjb", "sls", "sleep", "wjb", "gal", "cnsn"]);

describe("Windows QA PowerShell scripts (static)", () => {
  it.each(scripts)("%s: no function is named like a built-in alias (this made every 'R' report line fail)", (f) => {
    const names = [...read(f).matchAll(/^\s*function\s+([A-Za-z0-9_-]+)/gm)].map((m) => m[1].toLowerCase());
    if (f !== "build-installer.ps1") expect(names.length).toBeGreaterThan(0); // build-installer.ps1 defines no functions; for the others this proves the pattern really finds them
    expect(names.filter((n) => ALIASES.has(n))).toEqual([]);
  });

  it.each(scripts)("%s: ASCII only (Windows PowerShell 5.1 reads BOM-less UTF-8 as ANSI)", (f) => {
    expect([...read(f)].filter((c) => c.charCodeAt(0) > 127)).toEqual([]);
  });

  it.each(sandboxScripts)("%s refuses to run outside Windows Sandbox before it changes anything", (f) => {
    const s = read(f);
    const guard = s.indexOf('$env:USERNAME -ne "WDAGUtilityAccount"');
    expect(guard).toBeGreaterThan(-1);
    expect(s.slice(guard, guard + 400)).toMatch(/exit 2/);
    for (const mutating of ["Add-Content", "Set-Content", "New-Item", "Start-Process", "WriteAllText", "Stop-Process", "Install "]) {
      const first = s.indexOf(mutating);
      if (first > -1) expect(first, mutating).toBeGreaterThan(guard);
    }
  });

  it("upgrade-test.ps1 waits for every installer, and for the uninstaller to finish", () => {
    const s = read("upgrade-test.ps1");
    expect(s).toMatch(/Start-Process "C:\\in\\\$exe" -ArgumentList "\/S", "\/allusers" -Wait/);
    expect(s).toMatch(/Start-Process \$unin -ArgumentList "\/S", "\/allusers" -Wait/);
    expect(s).toMatch(/while|for \(\$i = 0; \$i -lt 45 -and \(Entries\)\.Count -gt 0/);
  });

  it("run-qa.ps1 uses npm.cmd everywhere, forward slashes for node, and never fails the run on the informational audit", () => {
    const s = read("run-qa.ps1");
    expect(s.match(/\{\s*npm\s/g) ?? []).toEqual([]); // every invocation is `{ npm.cmd ... }`; the step labels may say "npm ci"
    expect((s.match(/\{\s*npm\.cmd\s/g) ?? []).length).toBeGreaterThanOrEqual(5);
    expect(s).toContain("node docs/windows-qa/process-smoke.js");
    expect(s).toMatch(/Step "audit full \(info only\)" \{ npm\.cmd audit \} \$false \$true/);
    expect(s).toContain("OVERALL:");
  });

  it.each(sandboxScripts)("%s finds the uninstall entry by name prefix (the installer writes 'SG Starter <version>', not 'SG Starter')", (f) => {
    const s = read(f);
    expect(s).toContain('DisplayName -like "SG Starter*"');
    expect(s).not.toMatch(/DisplayName -eq "SG Starter"/);
  });

  it("upgrade-test.ps1 derives the install folder from UninstallString (the uninstall entry has no InstallLocation)", () => {
    const s = read("upgrade-test.ps1");
    expect(s).not.toMatch(/\.InstallLocation/);
    expect(s).toContain("UninstallString -match");
    expect(s).toMatch(/Split-Path -Parent \$unin1/);
  });

  it.each([["upgrade-test.wsb", "SG-upgrade-test", "upgrade-test.ps1"], ["portable-test.wsb", "SG-portable-test", "portable-test.ps1"]])("%s is offline, maps the input read-only and runs the guarded script", (f, folder, script) => {
    const w = read(f);
    expect(w).toContain("<Networking>Disable</Networking>");
    expect(w).toMatch(new RegExp(`<HostFolder>C:\\\\${folder}\\\\in</HostFolder>\\s*<SandboxFolder>C:\\\\in</SandboxFolder>\\s*<ReadOnly>true</ReadOnly>`));
    expect(w).toContain(`C:\\in\\${script}`);
  });

  it("build-installer.ps1 builds only after a passing QA run, never signs, publishes or pushes, and fails on an unreadable package", () => {
    const s = read("build-installer.ps1");
    const gate = s.indexOf("OVERALL: all required steps PASS");
    const build = s.indexOf("npm.cmd run package");
    expect(gate).toBeGreaterThan(-1);
    expect(build).toBeGreaterThan(gate);
    expect(s.slice(gate, build)).toContain("throw");
    expect(s).toContain('$env:CSC_IDENTITY_AUTO_DISCOVERY = "false"');
    expect(s).toContain("--publish never");
    for (const forbidden of ["signtool", "Set-AuthenticodeSignature", "git push", "git tag", "gh release", "Start-Process", "Uninstall"]) expect(s, forbidden).not.toContain(forbidden);
    expect(s).toMatch(/Could not read the package contents/);
    expect(s.indexOf("Remove-InstallerFiles\n")).toBeLessThan(build); // stale or partial installers are removed before the build...
    expect(s).toMatch(/Remove-InstallerFiles; throw "npm run package failed/); // ...and after a failed one
    expect(s).toMatch(/only adm-zip is bundled/);
  });

  it("portable-test.ps1 starts the EXE only after the guard, and keeps the screenshot types out of load-time resolution", () => {
    const s = read("portable-test.ps1");
    const guard = s.indexOf('$env:USERNAME -ne "WDAGUtilityAccount"');
    expect(s.indexOf("Start-Process $exe")).toBeGreaterThan(guard);
    expect(s.indexOf("[System.Windows.Forms.Screen]")).toBeGreaterThan(s.indexOf("$shot = @'"));
    expect(s).toContain("Get-Process -Name \"SG Starter\"");
  });
});
