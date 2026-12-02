import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { PortUsage } from "../../shared/types";
import { isPortAvailable } from "../ports/portManager";
import { killProcessTree } from "../process/processTree";

const run = promisify(execFile);

/** Finds the PID listening on `port` in `netstat -ano` output (Windows format). */
export function parseNetstat(output: string, port: number): number | null {
  for (const line of output.split(/\r?\n/)) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 5 || !/LISTENING/i.test(cols[3])) continue;
    if (cols[1].endsWith(`:${port}`)) {
      const pid = Number(cols[4]);
      if (Number.isFinite(pid)) return pid;
    }
  }
  return null;
}

async function lookup(port: number): Promise<{ pid: number; name: string | null } | null> {
  try {
    if (process.platform === "win32") {
      const { stdout } = await run("netstat", ["-ano", "-p", "tcp"], { timeout: 8000 });
      const pid = parseNetstat(stdout, port);
      if (pid == null) return null;
      let name: string | null = null;
      try {
        const t = await run("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { timeout: 8000 });
        name = t.stdout.match(/^"([^"]+)"/)?.[1] ?? null;
      } catch {
        /* name is optional */
      }
      return { pid, name };
    }
    const { stdout } = await run("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"], { timeout: 8000 });
    const pid = Number(stdout.trim().split(/\s+/)[0]);
    if (!Number.isFinite(pid)) return null;
    let name: string | null = null;
    try {
      name = (await run("ps", ["-p", String(pid), "-o", "comm="], { timeout: 5000 })).stdout.trim() || null;
    } catch {
      /* optional */
    }
    return { pid, name };
  } catch {
    return null;
  }
}

const OWNER_TTL_MS = 5 * 60 * 1000;
/** pid -> {port, seenAt} for processes reported by the last inspection. Only these may be killed. */
const recentOwners = new Map<number, { port: number; seenAt: number }>();
const PROTECTED_NAMES = /^(system|system idle process|registry|smss|csrss|wininit|services|lsass|svchost|winlogon|explorer|dwm)(\.exe)?$/i;

export function rememberPortOwner(pid: number, port: number, now = Date.now()): void {
  recentOwners.set(pid, { port, seenAt: now });
}

export async function inspectPorts(ports: number[]): Promise<PortUsage[]> {
  return Promise.all(
    ports.map(async (port) => {
      if (await isPortAvailable(port)) return { port, inUse: false, pid: null, name: null };
      const owner = await lookup(port);
      if (owner) rememberPortOwner(owner.pid, port);
      return { port, inUse: true, pid: owner?.pid ?? null, name: owner?.name ?? null };
    })
  );
}

export async function killPid(pid: number, now = Date.now()): Promise<{ ok: boolean; error?: string }> {
  if (!Number.isInteger(pid) || pid <= 4) return { ok: false, error: "Invalid PID." };
  if (pid === process.pid) return { ok: false, error: "That is SG Starter itself." };
  const seen = recentOwners.get(pid);
  if (!seen || now - seen.seenAt > OWNER_TTL_MS) {
    return { ok: false, error: "Refresh the port list first: SG Starter only kills processes it just saw listening on a port." };
  }
  // Re-check that this PID still owns that port (guards against PID reuse since the last refresh).
  const owner = await lookup(seen.port);
  if (!owner || owner.pid !== pid) {
    recentOwners.delete(pid);
    return { ok: false, error: "That process no longer owns the port. Refresh the list." };
  }
  if (owner.name && PROTECTED_NAMES.test(owner.name)) return { ok: false, error: `${owner.name} is a protected system process.` };
  killProcessTree(pid, "SIGKILL");
  recentOwners.delete(pid);
  return { ok: true };
}
