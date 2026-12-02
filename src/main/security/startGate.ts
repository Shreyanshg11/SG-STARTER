import type { ProjectConfig, ProjectRegistryEntry } from "../../shared/types";
import { readProjectConfig } from "../config/projectConfig";
import { resolveInsideProject } from "../utils/pathKey";
import { describeForReview, getTrust, type ReviewInfo, type TrustState } from "./trust";

export type GateResult =
  | { allowed: true; installScripts: boolean }
  | { allowed: false; invalid: string }
  | { allowed: false; state: Exclude<TrustState, "trusted">; review: ReviewInfo };

const isStr = (v: unknown): v is string => typeof v === "string";
export const isCmd = (c: unknown): boolean => {
  if (!c || typeof c !== "object") return false;
  const o = c as Record<string, unknown>;
  const env = o.env;
  const stop = o.stopCommand as Record<string, unknown> | undefined;
  return (
    isStr(o.id) && isStr(o.command) && o.command.length > 0 && Array.isArray(o.args) && o.args.every(isStr) &&
    (o.cwd === undefined || isStr(o.cwd)) &&
    (env === undefined || (!!env && typeof env === "object" && Object.values(env as object).every(isStr))) &&
    (stop === undefined || (!!stop && isStr(stop.command) && Array.isArray(stop.args) && stop.args.every(isStr)))
  );
};

/** The config file lives in an untrusted folder: check its shape before anything reads fields from it. */
export function configShapeProblem(raw: unknown): string | null {
  if (!raw || typeof raw !== "object") return "Project config is not valid.";
  const c = raw as Record<string, unknown>;
  const start = c.startCommands, install = c.installSteps;
  if (!Array.isArray(start) || start.length === 0 || start.length > 20 || !start.every(isCmd)) return "Project config has invalid start commands.";
  if (!Array.isArray(install) || install.length > 40 || !install.every(isCmd)) return "Project config has invalid install steps.";
  if (!Array.isArray(c.ports) || !c.ports.every((p) => Number.isInteger(p) && (p as number) >= 1 && (p as number) <= 65535)) return "Project config has invalid ports.";
  return null;
}

export const REPAIR_HINT = "Open Commands to repair it; the project id, pin and history are kept.";

/** Same check, worded for the person who has to act on it (start errors). */
export function validateConfigShape(raw: unknown): string | null {
  const problem = configShapeProblem(raw);
  return problem ? `${problem} ${REPAIR_HINT}` : null;
}

/** Single decision point for "may SG Starter run this project's commands right now, without asking?" */
export function gateProjectStart(config: ProjectConfig): GateResult {
  // Never read fields from a config whose shape is wrong: refuse it here too, not only in callers.
  const shape = validateConfigShape(config);
  if (shape) return { allowed: false, invalid: shape };
  for (const c of [...config.installSteps, ...config.startCommands]) {
    try {
      resolveInsideProject(config.projectPath, c.cwd ?? ".");
    } catch {
      return { allowed: false, invalid: `"${c.command}" would run in a folder outside the project (${c.cwd}). Refusing to start.` };
    }
  }
  const t = getTrust(config);
  if (t.state === "trusted") return { allowed: true, installScripts: t.installScripts };
  return { allowed: false, state: t.state, review: describeForReview(config) };
}

/** Auto-start / "Start pinned": only approved projects start; the rest are reported, never prompted for here. */
export function startablePinned(
  entries: ProjectRegistryEntry[],
  readConfig: (projectPath: string) => ProjectConfig | null = readProjectConfig
): { startable: ProjectRegistryEntry[]; needReview: ProjectRegistryEntry[] } {
  const startable: ProjectRegistryEntry[] = [];
  const needReview: ProjectRegistryEntry[] = [];
  for (const p of entries.filter((e) => e.pinned)) {
    const cfg = readConfig(p.projectPath);
    if (!cfg || validateConfigShape(cfg)) continue;
    (gateProjectStart({ ...cfg, projectPath: p.projectPath }).allowed ? startable : needReview).push(p);
  }
  return { startable, needReview };
}
