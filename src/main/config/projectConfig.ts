import * as crypto from "node:crypto";
import * as path from "node:path";
import type { DetectionResult, ProjectConfig, ProjectContext } from "../../shared/types";
import { projectConfigPath } from "./paths";
import { assertNoSymlinkWithin } from "../utils/safeFs";
import { jsonFileExists, readJsonFile, writeJsonFile } from "./jsonFile";

export function readProjectConfig(projectPath: string): ProjectConfig | null {
  const configPath = projectConfigPath(projectPath);
  try {
    assertNoSymlinkWithin(projectPath, configPath);
  } catch {
    return null; // a config reached through a symlink is never read
  }
  if (!jsonFileExists(configPath)) return null;
  return readJsonFile<ProjectConfig | null>(configPath, null);
}

export function writeProjectConfig(projectPath: string, config: ProjectConfig): void {
  assertNoSymlinkWithin(projectPath, projectConfigPath(projectPath)); // never write through a repo-supplied symlink
  writeJsonFile(projectConfigPath(projectPath), config);
}

/**
 * First run: build a ProjectConfig from a fresh detection result and persist it.
 * Subsequent runs: just load what's already on disk — this is what makes
 * "press Start, no setup" possible after the first time.
 */
export function loadOrCreateProjectConfig(
  projectPath: string,
  detection: DetectionResult,
  ctx: ProjectContext
): { config: ProjectConfig; isFirstRun: boolean } {
  const existing = readProjectConfig(projectPath);
  if (existing) {
    return { config: existing, isFirstRun: false };
  }

  const now = new Date().toISOString();
  const config: ProjectConfig = {
    projectId: crypto.randomUUID(),
    projectPath,
    projectName: path.basename(projectPath),
    frameworkId: detection.frameworkId,
    displayName: detection.displayName,
    ports: detection.defaultPorts,
    startCommands: detection.getStartCommands(ctx),
    installSteps: detection.getInstallSteps(ctx),
    pinned: false,
    lastRunAt: null,
    createdAt: now,
    terminalPreference: "integrated",
    detection: {
      tier: detection.tier,
      confidence: detection.confidence,
      reasons: detection.reasons,
      warnings: detection.warnings,
      ...(detection.packageManager ? { packageManager: detection.packageManager } : {}),
      ...(detection.pythonTool ? { pythonTool: detection.pythonTool } : {}),
    },
  };

  writeProjectConfig(projectPath, config);
  return { config, isFirstRun: true };
}
