import * as crypto from "node:crypto";
import * as fs from "node:fs";
import type { ProjectConfig, ProjectRegistryEntry } from "../../shared/types";
import { normalizeProjectKey } from "../utils/pathKey";
import { writeProjectConfig } from "./projectConfig";
import { listRegisteredProjects, upsertRegistryEntry } from "./projectRegistry";

export const PROJECT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** same = id is free or already belongs to this folder; copy = id belongs to another folder that still exists; moved = the registered folder is gone; invalid = not a UUID. */
export type IdentityAction = "same" | "copy" | "moved" | "invalid";

/**
 * The projectId inside <project>/.sgstarter/config.json travels with the folder when it is copied, so it cannot
 * be the identity by itself. A project's identity on this machine is its canonical folder; the id is only a
 * handle, re-issued whenever it would collide. Trust never follows the id (see security/trust.ts).
 */
export function resolveProjectIdentity(
  projectPath: string,
  config: Pick<ProjectConfig, "projectId">,
  registry: ProjectRegistryEntry[],
  exists: (p: string) => boolean = fs.existsSync,
  newId: () => string = crypto.randomUUID
): { projectId: string; action: IdentityAction } {
  if (typeof config.projectId !== "string" || !PROJECT_ID_PATTERN.test(config.projectId)) return { projectId: newId(), action: "invalid" };
  const owner = registry.find((p) => p.projectId === config.projectId);
  if (!owner || normalizeProjectKey(owner.projectPath) === normalizeProjectKey(projectPath)) return { projectId: config.projectId, action: "same" };
  return exists(owner.projectPath) ? { projectId: newId(), action: "copy" } : { projectId: config.projectId, action: "moved" };
}

/** Reconciles an existing on-disk config with the registry, re-issuing the id (and saving it) when needed. */
export function registerOpenedProject(projectPath: string, config: ProjectConfig): { config: ProjectConfig; action: IdentityAction } {
  const { projectId, action } = resolveProjectIdentity(projectPath, config, listRegisteredProjects());
  const next: ProjectConfig = { ...config, projectPath, projectId };
  if (projectId !== config.projectId) writeProjectConfig(projectPath, next);
  upsertRegistryEntry({
    projectId: next.projectId, projectPath, projectName: next.projectName, frameworkId: next.frameworkId,
    displayName: next.displayName, pinned: next.pinned, lastRunAt: next.lastRunAt, createdAt: next.createdAt,
  });
  return { config: next, action };
}
