import type { PortAssignment, ProjectConfig, ServiceSnapshot, ServicesOverview } from "../../shared/types";
import { checkServiceHealth, type HealthProbe } from "../health/serviceHealth";
import { roleOf, type EnvSyncPlan } from "../ports/envSync";
import type { ServiceProcessInfo } from "./processManager";
import { descendantsOf, type ProcRow } from "./processTable";

export interface OverviewInput {
  config: Pick<ProjectConfig, "startCommands">;
  processes: ServiceProcessInfo[];
  assignments: PortAssignment[];
  table: ProcRow[];
  envPlan: EnvSyncPlan;
  probe?: HealthProbe;
  now?: Date;
}

/** One row per service: state, ports and URL, uptime, child processes, last error, and real health. */
export async function buildServicesOverview(i: OverviewInput): Promise<ServicesOverview> {
  const now = i.now ?? new Date();
  const services = await Promise.all(
    i.config.startCommands.map(async (cmd): Promise<ServiceSnapshot> => {
      const proc = i.processes.find((p) => p.commandId === cmd.id) ?? null;
      const assignment = i.assignments.find((a) => a.serviceId === cmd.id) ?? null;
      const alive = proc?.alive ?? false;
      const crashed = !!proc && !proc.alive && proc.exitedAt !== null && proc.exitCode !== 0 && proc.lastError !== null;
      const port = alive || assignment ? assignment?.actual ?? null : null;
      const role = roleOf(cmd.id);
      const health = await checkServiceHealth({ alive, port: alive ? port : null, role }, i.probe, () => now);
      return {
        id: cmd.id, label: cmd.label, role,
        state: alive ? "running" : crashed ? "crashed" : "stopped",
        pid: alive ? proc!.pid : null,
        childPids: alive && proc!.pid != null ? descendantsOf(i.table, [proc!.pid]).filter((p) => p !== proc!.pid) : [],
        uptimeSeconds: alive && proc ? Math.max(0, Math.round((now.getTime() - Date.parse(proc.startedAt)) / 1000)) : null,
        exitCode: proc && !proc.alive ? proc.exitCode : null,
        lastError: proc?.lastError ?? null,
        assignment,
        url: port ? `http://localhost:${port}` : null,
        health,
      };
    })
  );
  return { services, envSyncs: i.envPlan.items, warnings: i.envPlan.warnings };
}
