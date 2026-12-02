import * as fs from "node:fs";
import * as path from "node:path";
import type { InstallStep, ProjectContext } from "../../shared/types";

export type NodePm = "npm" | "pnpm" | "yarn" | "bun";
export interface PmDecision {
  pm: NodePm;
  confidence: "high" | "medium" | "low";
  reason: string;
  version: string | null;
  warnings: string[];
}

const LOCKFILES: [string, NodePm][] = [
  ["pnpm-lock.yaml", "pnpm"], ["yarn.lock", "yarn"], ["bun.lockb", "bun"], ["bun.lock", "bun"],
  ["package-lock.json", "npm"], ["npm-shrinkwrap.json", "npm"],
];
const CONFIGS: [string, NodePm][] = [
  ["pnpm-workspace.yaml", "pnpm"], [".pnpmfile.cjs", "pnpm"], [".yarnrc.yml", "yarn"], [".yarnrc", "yarn"], [".yarn", "yarn"], ["bunfig.toml", "bun"],
];
const KNOWN = new Set<string>(["npm", "pnpm", "yarn", "bun"]);

function mtime(dir: string, name: string): number {
  try {
    return fs.statSync(path.join(dir, name)).mtimeMs;
  } catch {
    return 0;
  }
}

/**
 * Chooses the project's own package manager instead of assuming npm. Signals, strongest first:
 * the `packageManager` field, lockfiles, package-manager config files, then npm (ships with Node) as a low-confidence default.
 * Never installs or switches package managers; a missing one is reported by the tool check.
 */
export function detectNodePackageManager(ctx: ProjectContext): PmDecision {
  const warnings: string[] = [];
  const has = (name: string) => ctx.entries.includes(name);

  const locks = LOCKFILES.filter(([f]) => has(f));
  const lockPms = [...new Set(locks.map(([, pm]) => pm))];

  const field = typeof ctx.packageJson?.packageManager === "string" ? (ctx.packageJson.packageManager as string) : null;
  const m = field?.match(/^([a-z]+)@(.+)$/);
  if (m && KNOWN.has(m[1])) {
    const pm = m[1] as NodePm;
    const others = lockPms.filter((p) => p !== pm);
    if (others.length) warnings.push(`package.json says ${pm} but ${others.map((o) => locks.find(([, p]) => p === o)![0]).join(", ")} exists. Using ${pm}; the other lockfile looks stale.`);
    return { pm, confidence: "high", reason: `package.json "packageManager" is ${field}`, version: m[2].split("+")[0], warnings };
  }
  if (field) warnings.push(`package.json "packageManager" (${field}) is not a supported package manager; ignoring it.`);

  if (lockPms.length === 1) {
    return { pm: lockPms[0], confidence: "high", reason: `${locks.find(([, p]) => p === lockPms[0])![0]} found`, version: null, warnings };
  }
  if (lockPms.length > 1) {
    // Several lockfiles: the most recently written one is the one the team is actually using.
    const ranked = locks.map(([f, pm], i) => ({ f, pm, t: mtime(ctx.path, f), i })).sort((a, b) => b.t - a.t || a.i - b.i);
    const pick = ranked[0];
    warnings.push(`Multiple lockfiles (${locks.map(([f]) => f).join(", ")}). Using ${pick.pm} because ${pick.f} is the newest; remove the stale ones to avoid this warning.`);
    return { pm: pick.pm, confidence: "medium", reason: `${pick.f} is the newest of several lockfiles`, version: null, warnings };
  }

  const cfg = [...new Set(CONFIGS.filter(([f]) => has(f)).map(([, pm]) => pm))];
  if (cfg.length === 1) {
    return { pm: cfg[0], confidence: "medium", reason: `${CONFIGS.find(([f, pm]) => has(f) && pm === cfg[0])![0]} found (no lockfile yet)`, version: null, warnings };
  }
  if (cfg.length > 1) warnings.push(`Config files for several package managers (${cfg.join(", ")}) and no lockfile; defaulting to npm.`);

  return { pm: "npm", confidence: "low", reason: "no packageManager field or lockfile; defaulting to npm (ships with Node)", version: null, warnings };
}

export const pmLabel = (d: PmDecision): string => `${d.pm}${d.version ? `@${d.version}` : ""} (${d.reason})`;

export function pmInstallStep(pm: NodePm): InstallStep {
  return { id: `${pm}-install`, label: `Install packages (${pm})`, command: pm, args: ["install"] };
}

export function pmRun(pm: NodePm, script: string): { command: string; args: string[]; label: string } {
  return { command: pm, args: ["run", script], label: `${pm} run ${script}` };
}

/** Runs a locally installed binary (e.g. `next dev`) without letting the package manager download it. */
export function pmExec(pm: NodePm, bin: string, args: string[]): { command: string; args: string[]; label: string } {
  const [command, pre]: [string, string[]] =
    pm === "npm" ? ["npx", ["--no-install"]] : pm === "pnpm" ? ["pnpm", ["exec"]] : pm === "bun" ? ["bun", ["x"]] : ["yarn", []];
  return { command, args: [...pre, bin, ...args], label: `${pm} exec ${bin} ${args.join(" ")}`.trim() };
}
