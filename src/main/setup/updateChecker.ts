import { execFileSync } from "node:child_process";
import * as path from "node:path";
import type { ProjectConfig } from "../../shared/types";
import { resolveCommand } from "../utils/platformCommand";

export interface OutdatedPackage {
  name: string;
  current: string;
  latest: string;
}

function parseNpmOutdatedJson(output: string): OutdatedPackage[] {
  if (!output.trim()) return [];
  const data = JSON.parse(output) as Record<string, unknown>;
  const entries: OutdatedPackage[] = [];

  for (const [name, info] of Object.entries(data)) {
    // A real "npm outdated" entry has string current/latest fields. npm's
    // own error responses (e.g. { error: { code: "E403", ... } }) parse as
    // valid JSON too but don't look like this — skip anything that doesn't.
    if (
      info &&
      typeof info === "object" &&
      typeof (info as Record<string, unknown>).current === "string" &&
      typeof (info as Record<string, unknown>).latest === "string"
    ) {
      const record = info as { current: string; latest: string };
      entries.push({ name, current: record.current, latest: record.latest });
    }
  }

  return entries;
}

/**
 * `npm outdated --json` exits with code 1 when outdated packages exist (not
 * a real error) — the JSON is still on stdout, just attached to the thrown
 * error object rather than returned normally. Any genuine failure (no
 * network, no node_modules) is swallowed to an empty list; Phase 9 is a
 * nice-to-have check, not something that should break the dashboard.
 */
export function checkNpmOutdated(projectPath: string): OutdatedPackage[] {
  try {
    const output = execFileSync(resolveCommand("npm"), ["outdated", "--json"], {
      cwd: projectPath,
      encoding: "utf-8",
      timeout: 15000,
      shell: process.platform === "win32",
    });
    return parseNpmOutdatedJson(output);
  } catch (err) {
    const stdout = (err as { stdout?: string }).stdout;
    if (stdout) {
      try {
        return parseNpmOutdatedJson(stdout);
      } catch {
        return [];
      }
    }
    return [];
  }
}

export function checkPipOutdated(projectPath: string): OutdatedPackage[] {
  const pipCommand =
    process.platform === "win32"
      ? path.join(projectPath, ".venv", "Scripts", "pip.exe")
      : path.join(projectPath, ".venv", "bin", "pip");

  try {
    const output = execFileSync(pipCommand, ["list", "--outdated", "--format=json"], {
      encoding: "utf-8",
      timeout: 15000,
    });
    const data = JSON.parse(output) as { name: string; version: string; latest_version: string }[];
    return data.map((pkg) => ({ name: pkg.name, current: pkg.version, latest: pkg.latest_version }));
  } catch {
    return [];
  }
}

export interface UpdateCheckResult {
  npm: OutdatedPackage[];
  pip: OutdatedPackage[];
}

export function checkForUpdates(config: ProjectConfig): UpdateCheckResult {
  const usesNpm = config.installSteps.some((s) => s.command === "npm");
  const usesPip = config.installSteps.some((s) => s.command.toLowerCase().includes("pip"));

  return {
    npm: usesNpm ? checkNpmOutdated(config.projectPath) : [],
    pip: usesPip ? checkPipOutdated(config.projectPath) : [],
  };
}
