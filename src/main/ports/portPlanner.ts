import type { ProjectConfig, StartCommand } from "../../shared/types";
import { allocatePorts, type AllocatorDeps } from "./allocator";
import { isPortAvailable } from "./portManager";
import { applyPort } from "./portStrategy";

export interface PortChange {
  commandId: string;
  from: number;
  to: number;
}

export interface ResolvedStartPlan {
  commands: StartCommand[];
  changes: PortChange[];
}

/**
 * Compatibility wrapper over the joint allocator: checks every start command's configured port together, and
 * rewrites commands whose port had to change (see portStrategy for how each framework is told its port).
 */
export async function resolveStartPlan(config: ProjectConfig, deps?: AllocatorDeps): Promise<ResolvedStartPlan> {
  const assignments = await allocatePorts(
    config.startCommands.map((c, i) => ({ serviceId: c.id, desired: config.ports[i] ?? null })),
    deps ?? { isAvailable: isPortAvailable, ownerOf: async () => null }
  );
  const changes: PortChange[] = [];
  const commands = config.startCommands.map((cmd, i) => {
    const a = assignments[i];
    if (!a.changed || a.actual == null || a.desired == null) return cmd;
    changes.push({ commandId: cmd.id, from: a.desired, to: a.actual });
    return applyPort(cmd, a.actual).command;
  });
  return { commands, changes };
}
