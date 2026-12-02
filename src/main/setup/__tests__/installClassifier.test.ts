import { describe, it, expect } from "vitest";
import { classifyInstallFailure } from "../installClassifier";
import { redactSecrets } from "../../utils/redact";
import type { InstallErrorClass } from "../../../shared/types";

const step = (command: string, args: string[] = ["install"]) => ({ id: "s", label: `${command} ${args.join(" ")}`, command, args });
const classify = (output: string, over: { command?: string; args?: string[]; restricted?: boolean; spawnError?: string; exitCode?: number | null } = {}) =>
  classifyInstallFailure({ step: step(over.command ?? "npm", over.args), output, exitCode: over.exitCode ?? 1, restricted: over.restricted ?? false, spawnError: over.spawnError });

const table: [string, string, InstallErrorClass, boolean, { command?: string; restricted?: boolean }?][] = [
  ["tool missing (cmd.exe)", "'pnpm' is not recognized as an internal or external command,\noperable program or batch file.", "tool-missing", false, { command: "pnpm" }],
  ["tool missing (sh)", "sh: 1: poetry: not found", "tool-missing", false, { command: "poetry" }],
  ["npm network", "npm ERR! code ENOTFOUND\nnpm ERR! errno ENOTFOUND\nnpm ERR! network request to https://registry.npmjs.org/x failed, reason: getaddrinfo ENOTFOUND registry.npmjs.org", "network", true],
  ["npm timeout", "npm ERR! code ETIMEDOUT", "network", true],
  ["pip connection", "WARNING: Retrying (Retry(total=4)) after connection broken by 'NewConnectionError'\nERROR: Could not find a version that satisfies the requirement flask\nERROR: No matching distribution found for flask", "network", true],
  ["pnpm network", "ERR_PNPM_META_FETCH_FAIL ... ECONNRESET", "network", true],
  ["TLS inspection", "pip._vendor.urllib3.exceptions.SSLError: [SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed", "network", false],
  ["self-signed", "npm ERR! request to https://registry.npmjs.org failed, reason: self signed certificate in certificate chain", "network", false],
  ["pip conflict", "ERROR: Cannot install a and b because these package versions have conflicting dependencies.\nERROR: ResolutionImpossible", "dependency-conflict", false, { command: "pip" }],
  ["npm ERESOLVE", "npm ERR! code ERESOLVE\nnpm ERR! ERESOLVE unable to resolve dependency tree", "dependency-conflict", false],
  ["poetry solver", "SolverProblemError\n\nBecause a depends on b (<2) ... version solving failed.", "dependency-conflict", false, { command: "poetry" }],
  ["uv resolution", "  × No solution found when resolving dependencies:", "dependency-conflict", false, { command: "uv" }],
  ["pip python version", "ERROR: Package 'scipy' requires a different Python: 3.13.0 not in '<3.13,>=3.9'", "python-version", false, { command: "pip" }],
  ["poetry python range", "The current project's supported Python range (>=3.9,<3.12) is not compatible with some of the required packages Python requirement", "python-version", false, { command: "poetry" }],
  ["native build (MSVC)", "error: Microsoft Visual C++ 14.0 or greater is required. Get it with \"Microsoft C++ Build Tools\"\nFailed building wheel for numpy", "build-failed", false, { command: "pip" }],
  ["node-gyp", "npm ERR! gyp ERR! find Python\nnpm ERR! gyp ERR! stack Error: Could not find any Python installation to use", "build-failed", false],
  ["gcc missing header", "fatal error: Python.h: No such file or directory\nerror: command 'gcc' failed with exit code 1", "build-failed", false, { command: "pip" }],
  ["no matching pip", "ERROR: Could not find a version that satisfies the requirement notarealpkg==9.9\nERROR: No matching distribution found for notarealpkg==9.9", "no-matching-version", false, { command: "pip" }],
  ["npm ETARGET", "npm ERR! code ETARGET\nnpm ERR! notarget No matching version found for react@999", "no-matching-version", false],
  ["npm 404", "npm ERR! code E404\nnpm ERR! 404 Not Found - GET https://registry.npmjs.org/nope", "no-matching-version", false],
  ["wheels only, no wheel", "ERROR: Could not find a version that satisfies the requirement greenlet==2.0 (from versions: none)\nERROR: No matching distribution found for greenlet==2.0", "needs-install-scripts", false, { command: ".venv/bin/pip", restricted: true }],
  ["uv no-build", "error: Distribution `foo==1.0` can't be installed because it is marked as `--no-build` but has no binary distribution", "needs-install-scripts", false, { command: "uv", restricted: true }],
  ["pnpm frozen lockfile", "ERR_PNPM_OUTDATED_LOCKFILE Cannot install with \"frozen-lockfile\" because pnpm-lock.yaml is not up to date with package.json", "lockfile-mismatch", false, { command: "pnpm" }],
  ["npm ci mismatch", "npm ERR! `npm ci` can only install packages when your package.json and package-lock.json are in sync.", "lockfile-mismatch", false],
  ["corepack", "Usage Error: This project's package.json defines \"packageManager\": \"yarn@4.1.0\". However the current global version of Yarn is 1.22.", "package-manager-mismatch", false, { command: "yarn" }],
  ["npm 401", "npm ERR! code E401\nnpm ERR! 401 Unauthorized - GET https://npm.pkg.github.com/x", "auth", false],
  ["pip 403", "ERROR: HTTP error 403 Forbidden while getting https://private.example/simple/x", "auth", false, { command: "pip" }],
  ["EACCES", "npm ERR! code EACCES\nnpm ERR! syscall mkdir\nnpm ERR! path /usr/lib/node_modules", "permission", false],
  ["Windows access denied", "ERROR: Could not install packages due to an OSError: [WinError 5] Access is denied: 'C:\\\\x'", "permission", false, { command: "pip" }],
  ["EBUSY", "npm ERR! code EBUSY\nnpm ERR! syscall rmdir", "permission", false],
  ["disk full", "npm ERR! code ENOSPC\nnpm ERR! nospc ENOSPC: no space left on device", "disk-full", false],
  ["unknown", "something exploded in a way we have never seen", "unknown", false],
];

describe("install failure classification", () => {
  it.each(table)("%s → %s (retryable: %s)", (_name, output, errorClass, retryable, over) => {
    const c = classify(output, over);
    expect(c.errorClass).toBe(errorClass);
    expect(c.retryable).toBe(retryable);
    expect(c.summary.length).toBeGreaterThan(10);
    expect(c.recovery.length).toBeGreaterThan(0);
  });

  it("a spawn ENOENT is a missing tool even with no output", () => {
    const c = classify("", { command: "uv", spawnError: "ENOENT spawn uv ENOENT", exitCode: null });
    expect(c.errorClass).toBe("tool-missing");
    expect(c.recovery[0]).toMatch(/astral\.sh\/uv/); // a concrete way to get it
  });

  it("only transient network failures are marked retryable (nothing destructive or privileged is ever auto-retried)", () => {
    const retryable = table.filter((t) => t[3]).map((t) => t[2]);
    expect(new Set(retryable)).toEqual(new Set(["network"]));
  });

  it("the same pip failure is 'needs install scripts' only when restricted mode was active", () => {
    const out = "ERROR: Could not find a version that satisfies the requirement x\nERROR: No matching distribution found for x";
    expect(classify(out, { command: "pip", restricted: true }).errorClass).toBe("needs-install-scripts");
    expect(classify(out, { command: "pip", restricted: false }).errorClass).toBe("no-matching-version");
  });

  it("recovery advice never tells the user to run as administrator, delete folders for them, or disable TLS checks", () => {
    for (const [, output, , , over] of table) {
      const text = classify(output, over).recovery.join(" ").toLowerCase();
      expect(text).not.toMatch(/sudo |run as administrator and|--trusted-host|strict-ssl false|rm -rf/);
    }
    expect(classify("self signed certificate", {}).recovery.join(" ")).toMatch(/Do not disable certificate checking/);
  });

  it("python-version recovery explains that SG Starter will not delete .venv or change pins", () => {
    const text = classify("requires a different Python: 3.13", { command: "pip" }).recovery.join(" ");
    expect(text).toMatch(/will not delete/);
    expect(text).toMatch(/never changes pinned versions/);
  });
});

describe("secret redaction", () => {
  it.each([
    ["URL password", "fetching https://user:s3cretPass@registry.example.com/pkg", "s3cretPass"],
    ["npm auth token line", "//registry.npmjs.org/:_authToken=npm_abcdefghijklmnopqrstuvwxyz0123456789", "abcdefghijklmnopqrstuvwxyz"],
    ["bearer header", "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig", "eyJhbGciOiJIUzI1NiJ9"],
    ["github token", "token ghp_abcdefghijklmnopqrstuvwxyz0123456789 used", "ghp_abcdefghij"],
    ["cli flag", "pip install --password hunter2 --index-url x", "hunter2"],
    ["env style", "DATABASE_PASSWORD=hunter2hunter2", "hunter2hunter2"],
    ["api key env", "OPENAI_API_KEY: sk-abcdefghijklmnopqrstuvwxyz1234", "sk-abcdefghij"],
    ["aws key", "id AKIAABCDEFGHIJKLMNOP leaked", "AKIAABCDEFGHIJKLMNOP"],
  ])("%s is masked", (_n, text, secret) => {
    const out = redactSecrets(text);
    expect(out).not.toContain(secret);
    expect(out).toContain("***");
  });
  it("ordinary output is left alone", () => {
    const text = "added 120 packages in 4s\nhttps://registry.npmjs.org/react";
    expect(redactSecrets(text)).toBe(text);
  });
});
