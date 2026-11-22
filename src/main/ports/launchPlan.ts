import type { PortAssignment, ProjectConfig, StartCommand } from "../../shared/types";
import { allocatePorts, type AllocatorDeps } from "./allocator";
import { envForService, planEnvSync, type EnvSyncPlan } from "./envSync";
import { applyPort } from "./portStrategy";

export interface LaunchPlan {
  /** one entry per service of the project, in command order: running ones keep what they have */
  assignments: PortAssignment[];
  /** what the services being started now were given */
  fresh: PortAssignment[];
  /** the commands to launch: ports applied, env overrides injected */
  commands: StartCommand[];
  envPlan: EnvSyncPlan;
  /** human-readable notes for the logs */
  messages: string[];
}

/**
 * Everything decided before launch, in one pure step: joint port allocation (running services keep and reserve their
 * ports), the framework-specific way to hand each service its port, and frontend API URLs that follow the backend's
 * real port. Nothing is written to disk and nothing is started here.
 */
export async function planLaunch(
  config: Pick<ProjectConfig, "projectPath" | "startCommands" | "ports">,
  toStart: StartCommand[],
  live: PortAssignment[],
  deps: Omit<AllocatorDeps, "reserved">
): Promise<LaunchPlan> {
  const fresh = await allocatePorts(
    toStart.map((c) => ({ serviceId: c.id, desired: config.ports[config.startCommands.findIndex((x) => x.id === c.id)] ?? null })),
    { ...deps, reserved: live.map((a) => a.actual).filter((p): p is number => p != null) }
  );
  const assignments = config.startCommands.map((c) => [...live, ...fresh].find((a) => a.serviceId === c.id)).filter((a): a is PortAssignment => !!a);
  const envPlan = planEnvSync(config, assignments);

  const commands = toStart.map((c) => {
    const a = fresh.find((x) => x.serviceId === c.id)!;
    const withPort = a.changed && a.actual != null ? applyPort(c, a.actual).command : c;
    const extra = envForService(envPlan, c.id);
    return Object.keys(extra).length ? { ...withPort, env: { ...withPort.env, ...extra } } : withPort;
  });

  const messages = [
    ...fresh.filter((a) => a.changed || a.failed).map((a) => `${a.serviceId}: ${a.reason}.`),
    ...envPlan.items.map((i) => `${i.serviceId}: ${i.variable} is set to ${i.value} for this run (${i.reason}). Your .env files are unchanged.`),
    ...envPlan.warnings.map((w) => `Warning: ${w}`),
  ];
  return { assignments, fresh, commands, envPlan, messages };
}
