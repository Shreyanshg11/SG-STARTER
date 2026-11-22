import type { ProjectConfig, ProjectHealthSnapshot } from "../../shared/types";
import type { ProcessManager } from "../process/processManager";
import { checkRelevantTools } from "../setup/systemChecks";
import {
  getDependencyCounts,
  getDiskSpace,
  getProcessResourceUsage,
  getProjectDirectorySizeMB,
} from "./healthMetrics";

export function buildHealthSnapshot(config: ProjectConfig, processManager: ProcessManager): ProjectHealthSnapshot {
  const installCommands = config.installSteps.map((s) => s.command);
  const versions = checkRelevantTools(installCommands);

  const pids = processManager.getPids(config.projectId);
  const usage = getProcessResourceUsage(pids);

  const startedAt = processManager.getStartedAt(config.projectId);
  const runningTimeSeconds = startedAt ? Math.round((Date.now() - startedAt.getTime()) / 1000) : null;

  return {
    versions,
    dependencyCounts: getDependencyCounts(config.projectPath),
    cpuPercent: usage?.cpuPercent ?? null,
    memoryMB: usage?.memoryMB ?? null,
    projectSizeMB: getProjectDirectorySizeMB(config.projectPath),
    disk: getDiskSpace(config.projectPath),
    runningTimeSeconds,
  };
}
