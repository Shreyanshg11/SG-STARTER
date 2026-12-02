import type { PortAssignment, PortOwner } from "../../shared/types";
import { isPortAvailable } from "./portManager";

export interface PortRequest {
  serviceId: string;
  /** the configured port, or null when the service has none */
  desired: number | null;
}
export interface AllocatorDeps {
  isAvailable(port: number): Promise<boolean>;
  ownerOf(port: number): Promise<PortOwner | null>;
  /** ports held by this project's services that are already running (never handed out again) */
  reserved?: number[];
  maxScan?: number;
}

const describe = (o: PortOwner | null) => (o ? `${o.name ?? "another program"}${o.pid != null ? ` (PID ${o.pid})` : ""}` : "another program");

/**
 * Gives every service a port, together rather than one by one:
 *  - the configured port is kept whenever it is free;
 *  - otherwise the next free port is used, and the assignment says which program was in the way;
 *  - two services of one project can never end up on the same port, even if both ask for it;
 *  - ports of already-running services of the project are reserved.
 * It only chooses; it never kills anything.
 */
export async function allocatePorts(requests: PortRequest[], deps: AllocatorDeps): Promise<PortAssignment[]> {
  const taken = new Map<number, string>(); // port -> service that holds it in this plan
  (deps.reserved ?? []).forEach((p) => taken.set(p, "a service that is already running"));
  const max = deps.maxScan ?? 50;
  const out: PortAssignment[] = [];

  for (const req of requests) {
    if (req.desired == null) {
      out.push({ serviceId: req.serviceId, desired: null, actual: null, changed: false, failed: false, reason: "no port configured for this service", owner: null });
      continue;
    }
    const holder = taken.get(req.desired);
    const free = holder ? false : await deps.isAvailable(req.desired);
    if (free) {
      taken.set(req.desired, req.serviceId);
      out.push({ serviceId: req.serviceId, desired: req.desired, actual: req.desired, changed: false, failed: false, reason: "configured port is free", owner: null });
      continue;
    }
    const owner = holder ? null : await deps.ownerOf(req.desired);
    const why = holder ? `port ${req.desired} is already used by ${holder}` : `port ${req.desired} is in use by ${describe(owner)}`;

    let found: number | null = null;
    for (let p = req.desired + 1; p < Math.min(req.desired + 1 + max, 65536) && found === null; p++) {
      if (!taken.has(p) && (await deps.isAvailable(p))) found = p;
    }
    if (found === null) {
      out.push({ serviceId: req.serviceId, desired: req.desired, actual: req.desired, changed: false, failed: true, reason: `${why}; no free port found within ${max} ports, so ${req.desired} is kept and the service will probably fail to start`, owner });
      continue;
    }
    taken.set(found, req.serviceId);
    out.push({ serviceId: req.serviceId, desired: req.desired, actual: found, changed: true, failed: false, reason: `${why}; using ${found} instead`, owner });
  }
  return out;
}

/** Real checks: bind test for availability, and the OS table to name the program in the way. */
export function defaultAllocatorDeps(ownerOf: (port: number) => Promise<PortOwner | null>, reserved: number[] = []): AllocatorDeps {
  return { isAvailable: isPortAvailable, ownerOf, reserved };
}
