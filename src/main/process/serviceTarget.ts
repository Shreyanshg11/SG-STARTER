import type { ProjectConfig } from "../../shared/types";
import { readProjectConfig } from "../config/projectConfig";
import { listRegisteredProjects } from "../config/projectRegistry";
import { assertRegisteredProject, normalizeProjectKey } from "../security/pathGuard";
import { validateConfigShape } from "../security/startGate";

/**
 * IPC guard for per-service actions: the project must be registered, the id must belong to that folder, and the
 * service must be one of the project's own start commands. Anything else throws.
 */
export function resolveServiceTarget(projectId: unknown, projectPath: unknown, ...service: [commandId?: unknown]): { config: ProjectConfig; projectPath: string } {
  if (typeof projectId !== "string") throw new Error("Invalid project.");
  const root = assertRegisteredProject(projectPath);
  const entry = listRegisteredProjects().find((p) => p.projectId === projectId);
  if (!entry || normalizeProjectKey(entry.projectPath) !== normalizeProjectKey(root)) throw new Error("Unknown project.");
  const raw = readProjectConfig(root);
  if (!raw || validateConfigShape(raw)) throw new Error("Project config is missing or invalid.");
  const config = { ...raw, projectPath: root };
  // Passing a third argument (even undefined) means "a service was asked for": it must then be one of the project's own.
  if (service.length > 0 && !(typeof service[0] === "string" && config.startCommands.some((c) => c.id === service[0]))) throw new Error("Unknown service.");
  return { config, projectPath: root };
}
