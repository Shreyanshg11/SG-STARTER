import type { PortAssignment, RunningProject } from "../../shared/types";
import type { ServiceProcessInfo } from "./processManager";
import { descendantsOf, type ProcRow } from "./processTable";

/** Every project with at least one live service, and what each service is doing right now. */
export function buildRunningOverview(
  entries: { projectId: string; projectName: string; projectPath: string }[],
  getServices: (projectId: string) => ServiceProcessInfo[],
  assignments: Map<string, PortAssignment[]>,
  table: ProcRow[],
  now: Date = new Date()
): RunningProject[] {
  const out: RunningProject[] = [];
  for (const e of entries) {
    const live = getServices(e.projectId).filter((s) => s.alive);
    if (live.length === 0) continue;
    out.push({
      projectId: e.projectId, projectName: e.projectName, projectPath: e.projectPath,
      services: live.map((s) => {
        const port = assignments.get(e.projectId)?.find((a) => a.serviceId === s.commandId)?.actual ?? null;
        return {
          id: s.commandId, label: s.commandId, pid: s.pid, port, url: port ? `http://localhost:${port}` : null,
          uptimeSeconds: Math.max(0, Math.round((now.getTime() - Date.parse(s.startedAt)) / 1000)),
          childCount: s.pid != null ? descendantsOf(table, [s.pid]).length - 1 : 0,
        };
      }),
    });
  }
  return out;
}
