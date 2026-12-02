import type { InstallErrorClass } from "../../shared/types";
import { redactSecrets } from "../utils/redact";
import { TOOL_HINTS, baseCommand, toolForCommand } from "./toolHints";

export interface ClassifyInput {
  step: { id: string; label: string; command: string; args: string[] };
  output: string;
  exitCode: number | null;
  spawnError?: string;
  /** true when install scripts were not approved and the step ran in restricted mode */
  restricted: boolean;
}
export interface Classification {
  errorClass: InstallErrorClass;
  summary: string;
  recovery: string[];
  /** safe to run again automatically (transient, idempotent) */
  retryable: boolean;
}

const has = (text: string, ...patterns: RegExp[]) => patterns.some((p) => p.test(text));

/**
 * Turns a failed install step into something a person can act on. Recovery text is instructions only:
 * SG Starter never deletes node_modules/.venv, changes pinned versions, or approves scripts on its own.
 */
export function classifyInstallFailure(i: ClassifyInput): Classification {
  const out = `${i.spawnError ?? ""}\n${i.output}`;
  const base = baseCommand(i.step.command);
  const isPy = /pip|uv|poetry|pipenv|python/.test(base);
  // The command line itself can carry a secret (for example an index URL with a password).
  const manual = `Run it yourself in the project folder to see the full output: ${redactSecrets([i.step.command, ...i.step.args].join(" "))}`;

  if (i.spawnError?.includes("ENOENT") || has(out, /is not recognized as an internal or external command/i, /command not found/i, /: not found\s*$/im, /spawn .* ENOENT/i)) {
    const tool = toolForCommand(i.step.command);
    return { errorClass: "tool-missing", retryable: false, summary: `"${base}" is not installed or is not on PATH.`, recovery: [tool && TOOL_HINTS[tool] ? TOOL_HINTS[tool] : `Install "${base}" and make sure it is on PATH.`, "Restart SG Starter after installing so it sees the updated PATH.", "Then press Start again."] };
  }
  if (has(out, /CERTIFICATE_VERIFY_FAILED/, /UNABLE_TO_VERIFY_LEAF_SIGNATURE/, /self[- ]signed certificate/i, /certificate (?:has expired|verify failed)/i)) {
    return { errorClass: "network", retryable: false, summary: "A TLS certificate could not be verified (often a corporate proxy or an expired system clock).", recovery: ["Check the system date and time.", "On a company network, configure the proxy's CA certificate for npm/pip (for example `npm config set cafile <file>` or `pip config set global.cert <file>`).", "Do not disable certificate checking just to get past this."] };
  }
  if (has(out, /ENOTFOUND/, /ETIMEDOUT/, /ECONNRESET/, /ECONNREFUSED/, /EAI_AGAIN/, /socket hang up/i, /getaddrinfo/i, /Temporary failure in name resolution/i, /Could not resolve host/i, /Network is unreachable/i, /Connection (?:broken|reset|timed out)/i, /Max retries exceeded/i, /Read timed out/i, /ReadTimeoutError/, /NewConnectionError/, /network request failed/i, /ERR_SOCKET_TIMEOUT/, /fetch failed/i)) {
    return { errorClass: "network", retryable: true, summary: "The package registry could not be reached.", recovery: ["Check your internet connection, VPN or proxy settings.", "Press Start again to retry; completed steps are skipped.", "On a company network, configure the proxy for npm/pip."] };
  }
  if (i.restricted && isPy && has(out, /No matching distribution found/i, /Could not find a version that satisfies/i, /no-build|--no-build|only-binary|has no binary distribution|no wheel/i, /Failed building wheel/i)) {
    return { errorClass: "needs-install-scripts", retryable: false, summary: "A package has no prebuilt wheel, and building from source is not allowed because install scripts were not approved.", recovery: ["Press Start and choose \"Approve and allow install scripts\" if you trust this project (it will then build from source).", "Or pin a version that ships a wheel for your Python version, or use a Python version that has wheels.", "The Python compatibility panel lists known version problems."] };
  }
  if (has(out, /requires a different Python/i, /Requires-Python/i, /requires Python [<>=!~0-9]/i, /is not supported on this Python/i, /python_requires/i, /supported Python range .* is not compatible/i, /The currently activated Python version .* is not supported/i)) {
    return { errorClass: "python-version", retryable: false, summary: "A dependency does not support the Python version in use.", recovery: ["Open the Python compatibility panel to see which installed Python versions fit this project.", "Create the environment with a matching interpreter, for example `py -3.12 -m venv .venv` (delete the old .venv yourself first; SG Starter will not delete it).", "Or move the package to a release that supports your Python version. SG Starter never changes pinned versions for you."] };
  }
  if (has(out, /ResolutionImpossible/, /conflicting dependencies/i, /ERESOLVE/, /Could not resolve dependency/i, /Unable to resolve dependency tree/i, /SolverProblemError/, /version solving failed/i, /No solution found when resolving dependencies/i)) {
    return { errorClass: "dependency-conflict", retryable: false, summary: "Two dependencies require incompatible versions of the same package.", recovery: ["Read the conflicting package names in the output below.", "Align the versions in your manifest (package.json / requirements.txt / pyproject.toml). SG Starter will not change pinned versions for you.", "npm only: `npm install --legacy-peer-deps` ignores peer conflicts; it can hide real problems, so use it only if you accept that."] };
  }
  if (has(out, /Failed building wheel/i, /failed-wheel-build/, /subprocess-exited-with-error/, /gyp ERR!/, /node-gyp/i, /Microsoft Visual C\+\+ \d+\.\d+ or greater is required/i, /error: command '.*' failed/i, /fatal error: .*\.h: No such file/i, /Could not build wheels/i, /\bMSB\d{4}\b/, /error: linker/i)) {
    return { errorClass: "build-failed", retryable: false, summary: "A package had to be compiled and the build failed.", recovery: ["Windows: install \"Build Tools for Visual Studio\" with the \"Desktop development with C++\" workload. Linux: install build-essential and the Python/Node headers. macOS: run `xcode-select --install`.", "Or choose a package version / Python version that ships a prebuilt wheel (see the Python compatibility panel).", "Then press Start again."] };
  }
  if (has(out, /No matching distribution found/i, /Could not find a version that satisfies/i, /\bETARGET\b/, /notarget/i, /No matching version found/i, /\bE404\b/, /is not in this registry/i)) {
    return { errorClass: "no-matching-version", retryable: false, summary: "A requested package or version does not exist (or has no release for this platform/Python version).", recovery: ["Check the package name and version for typos.", isPy ? "On a very new Python (3.13) some packages have no wheels yet: see the Python compatibility panel, or try Python 3.12." : "Check that the version is published and your registry is configured correctly.", "SG Starter will not change versions for you."] };
  }
  if (has(out, /ERR_PNPM_OUTDATED_LOCKFILE/, /ERR_PNPM_FROZEN_LOCKFILE/, /lockfile.*(?:needs to be updated|out of date|not up to date)/i, /npm ci`? can only install packages when/i, /\bEUSAGE\b/, /frozen-lockfile/i)) {
    return { errorClass: "lockfile-mismatch", retryable: false, summary: "The lockfile does not match the manifest.", recovery: ["Run the package manager's normal install in the project folder to refresh the lockfile, then commit it.", "Or restore the lockfile from version control if it was changed by accident."] };
  }
  if (has(out, /This project is configured to use (?:pnpm|yarn|npm|bun)/i, /Usage Error: This project's package\.json defines "packageManager"/, /packageManager.*(?:does not match|mismatch)/i, /\bcorepack\b/i)) {
    return { errorClass: "package-manager-mismatch", retryable: false, summary: "The project requires a specific package manager or version.", recovery: ["Run `corepack enable` so the version in package.json's \"packageManager\" field is used.", "Or install that exact package manager version yourself."] };
  }
  if (has(out, /\bE401\b/, /\bE403\b/, /401 Unauthorized/i, /403 Forbidden/i, /authentication required/i, /ERR_PNPM_FETCH_40[13]/, /Invalid credentials/i)) {
    return { errorClass: "auth", retryable: false, summary: "The registry rejected the credentials (private package or expired token).", recovery: ["Log in to the registry (`npm login`, or configure the pip index URL).", "Check .npmrc / pip.conf for an expired token. SG Starter does not show or store tokens."] };
  }
  if (has(out, /\bEACCES\b/, /\bEPERM\b/, /Permission denied/i, /Access is denied/i, /operation not permitted/i, /\bEBUSY\b/)) {
    return { errorClass: "permission", retryable: false, summary: "A file or folder could not be written (permissions or a file in use).", recovery: ["Close editors, dev servers and antivirus scans that may be using the project folder.", "Make sure the folder is not read-only or inside a protected location.", "Do not run SG Starter as administrator to get around this."] };
  }
  if (has(out, /\bENOSPC\b/, /No space left on device/i, /not enough space on the disk/i)) {
    return { errorClass: "disk-full", retryable: false, summary: "The disk is full.", recovery: ["Free up disk space (package caches can be cleared with `npm cache clean --force` or `pip cache purge`).", "Then press Start again."] };
  }
  return { errorClass: "unknown", retryable: false, summary: `"${i.step.label}" failed${i.exitCode != null ? ` with exit code ${i.exitCode}` : ""}.`, recovery: ["Read the last lines of output below for the cause.", manual, "Press Start again once it is fixed; completed steps are skipped."] };
}
