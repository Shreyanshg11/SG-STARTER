import type { ProjectConfig } from "../../shared/types";
import { readProjectConfig } from "../config/projectConfig";
import { findEnvironments } from "../security/environments";
import { assertRegisteredProject } from "../security/pathGuard";
import { gateProjectStart, validateConfigShape } from "../security/startGate";
import { recordKnownEnvironments, rebaselineManifests } from "../security/trust";
import { resolveServiceTarget } from "../process/serviceTarget";
import type { Installer } from "./installer";

export type UpdateResult = { success: boolean; error?: string; needsTrust?: { commands: string[] } };

/**
 * An update runs package-manager commands in the project folder, so it follows exactly the rules of a Start: the
 * folder must be registered, the id must belong to it, and the user must have approved the project. Without the
 * install-script approval, the update runs restricted (--ignore-scripts / --only-binary).
 */
export async function runGuardedUpdate(installer: Pick<Installer, "runUpdate">, args: unknown): Promise<UpdateResult> {
  const a = (args && typeof args === "object" ? args : {}) as Record<string, unknown>;
  if (a.ecosystem !== "npm" && a.ecosystem !== "pip") return { success: false, error: "Unsupported update type." };
  let config: ProjectConfig;
  try {
    config = resolveServiceTarget(a.projectId, a.projectPath).config;
  } catch (err) {
    return { success: false, error: (err as Error).message };
  }
  const gate = gateProjectStart(config);
  if (!gate.allowed) {
    if ("invalid" in gate) return { success: false, error: gate.invalid };
    return { success: false, error: "This project has not been approved yet. Press Start to review it first.", needsTrust: { commands: gate.review.commands } };
  }
  const envsBefore = new Set(findEnvironments(config).map((e) => e.path));
  const success = await installer.runUpdate(config.projectId, config.projectPath, a.ecosystem, gate.installScripts);
  // Only a successful update is "ours": lockfiles it changed are re-baselined (only the dependency hash moves) and
  // environments it created are recorded. A failed or partial update leaves whatever it touched to be reviewed.
  if (success) {
    rebaselineManifests(config);
    recordKnownEnvironments(config, findEnvironments(config).map((e) => e.path).filter((p) => !envsBefore.has(p)));
  }
  return { success };
}

/** Checking for updates also runs programs from the folder (npm, the project's own .venv pip): approved projects only. */
export function canCheckUpdates(projectPath: unknown): ProjectConfig | null {
  try {
    const root = assertRegisteredProject(projectPath);
    const raw = readProjectConfig(root);
    if (!raw || validateConfigShape(raw)) return null;
    const config = { ...raw, projectPath: root };
    return gateProjectStart(config).allowed ? config : null;
  } catch {
    return null;
  }
}
