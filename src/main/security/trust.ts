import * as path from "node:path";
import type { ProjectConfig, StartCommand, TrustRecord } from "../../shared/types";
import { readGlobalConfig, writeGlobalConfig } from "../config/projectRegistry";
import { formatCommands } from "../extras/commandText";
import { normalizeProjectKey } from "../utils/pathKey";
import { collectExecDetails, coreFingerprint, manifestsFingerprint } from "./execDetails";
import { findEnvironments, type EnvironmentInfo } from "./environments";

export { commandsFingerprint } from "./execDetails";
type Runnable = Pick<ProjectConfig, "projectPath" | "startCommands" | "installSteps">;

/**
 * review = never approved (includes every project that predates trust)
 * changed = approved before, but commands/scripts or dependency files differ now
 * environments = commands unchanged, but a node_modules/.venv appeared that nobody acknowledged
 */
export type TrustState = "trusted" | "review" | "changed" | "environments";

export interface TrustInfo {
  state: TrustState;
  installScripts: boolean;
  knownEnvs: string[];
  /** for state "changed": which part differs */
  changed: ("commands" | "dependencies")[];
  /** for state "environments": folders awaiting acknowledgement */
  unknownEnvs: string[];
}

export interface ReviewInfo {
  commands: string[];
  scripts: string[];
  files: string[];
  manifests: string[];
  environments: EnvironmentInfo[];
}

const keyOf = (config: Runnable): string => normalizeProjectKey(config.projectPath);

/** Approval is keyed by canonical folder path, never by projectId, so copying or moving a folder never carries trust along. */
export function getTrust(config: Runnable): TrustInfo {
  const rec = readGlobalConfig().trusted?.[keyOf(config)];
  if (!rec) return { state: "review", installScripts: false, knownEnvs: [], changed: [], unknownEnvs: [] };

  const changed: TrustInfo["changed"] = [];
  if (rec.fingerprint !== coreFingerprint(config)) changed.push("commands");
  if (rec.manifests !== manifestsFingerprint(config)) changed.push("dependencies");
  if (changed.length) return { state: "changed", installScripts: false, knownEnvs: [], changed, unknownEnvs: [] };

  const known = new Set(rec.knownEnvs ?? []);
  const unknownEnvs = findEnvironments(config).map((e) => e.path).filter((p) => !known.has(p));
  return { state: unknownEnvs.length ? "environments" : "trusted", installScripts: rec.installScripts === true, knownEnvs: [...known], changed: [], unknownEnvs };
}

function write(config: Runnable, record: TrustRecord): void {
  const g = readGlobalConfig();
  writeGlobalConfig({ ...g, trusted: { ...g.trusted, [keyOf(config)]: record } });
}

/** Records approval in the user-level config (outside the project folder, so a repo cannot approve itself). */
export function trustProject(config: Runnable, opts: { installScripts: boolean; knownEnvs?: string[] }): void {
  write(config, {
    fingerprint: coreFingerprint(config),
    manifests: manifestsFingerprint(config),
    installScripts: opts.installScripts,
    knownEnvs: [...new Set(opts.knownEnvs ?? [])].sort(),
  });
}

export function revokeTrust(projectPath: string): void {
  const g = readGlobalConfig();
  const trusted = { ...g.trusted };
  delete trusted[normalizeProjectKey(projectPath)];
  writeGlobalConfig({ ...g, trusted });
}

/**
 * After SG Starter itself ran an approved install, lockfiles may legitimately have been created or updated.
 * Re-baseline ONLY the dependency-manifest hash, and only if the commands/scripts part still matches, so an
 * install can never launder a change to commands, scripts or executed files.
 */
export function rebaselineManifests(config: Runnable): void {
  const rec = readGlobalConfig().trusted?.[keyOf(config)];
  if (!rec || rec.fingerprint !== coreFingerprint(config)) return;
  write(config, { ...rec, manifests: manifestsFingerprint(config) });
}

/** Marks environment folders SG Starter created itself (so they don't trigger an acknowledgement). */
export function recordKnownEnvironments(config: Runnable, envs: string[]): void {
  const info = getTrust(config);
  if (info.state !== "trusted" && info.state !== "environments") return; // never alters an unapproved/changed project
  const rec = readGlobalConfig().trusted?.[keyOf(config)]!;
  write(config, { ...rec, knownEnvs: [...new Set([...(rec.knownEnvs ?? []), ...envs])].sort() });
}

/** What the user is asked to approve. */
export function describeForReview(config: Runnable): ReviewInfo {
  const d = collectExecDetails(config);
  const lines = (label: string, list: { command: string; args: string[]; cwd?: string }[]) =>
    formatCommands(list).split("\n").filter(Boolean).map((l) => `${label}: ${l}`);
  const extras: string[] = [];
  for (const c of [...config.installSteps, ...config.startCommands] as StartCommand[]) {
    if (c.env && Object.keys(c.env).length) extras.push(`env for "${c.command}": ${Object.entries(c.env).map(([k, v]) => `${k}=${v}`).join(" ")}`);
  }
  for (const c of config.startCommands) if (c.stopCommand) extras.push(`on stop: ${c.stopCommand.command} ${c.stopCommand.args.join(" ")}`);
  return {
    commands: [...lines("install", config.installSteps), ...lines("start", config.startCommands), ...extras],
    scripts: Object.entries(d.scripts).map(([k, v]) => `${k}: ${v}`),
    files: Object.keys(d.files),
    manifests: Object.keys(d.manifests),
    environments: findEnvironments(config),
  };
}

void path;
