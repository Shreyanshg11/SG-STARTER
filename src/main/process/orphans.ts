import { execFileSync } from "node:child_process";
import type { OrphanProcess } from "../../shared/types";
import type { ProcessRegistry, TrackedProcess } from "./processRegistry";

export interface OrphanDeps {
  isAlive(pid: number): boolean;
  /** when the OS says the process started, or null if unknown */
  startMs(pid: number): number | null;
}
/** The OS start time and our recorded launch time must agree within this window (clock resolution + spawn delay). */
const START_TOLERANCE_MS = 15_000;

const run = (cmd: string, args: string[]): string | null => {
  try {
    return execFileSync(cmd, args, { encoding: "utf-8", timeout: 8000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
};

export function processStartMs(pid: number, exec: (c: string, a: string[]) => string | null = run, platform: NodeJS.Platform = process.platform, now = Date.now()): number | null {
  if (platform === "win32") {
    const out = exec("powershell", ["-NoProfile", "-NonInteractive", "-Command", `(Get-Process -Id ${Math.trunc(pid)}).StartTime.ToUniversalTime().ToString('o')`]);
    const ms = out ? Date.parse(out.trim()) : NaN;
    return Number.isFinite(ms) ? ms : null;
  }
  const out = exec("ps", ["-o", "etimes=", "-p", String(Math.trunc(pid))]);
  const sec = out ? parseInt(out.trim(), 10) : NaN;
  return Number.isFinite(sec) ? now - sec * 1000 : null;
}

export const defaultOrphanDeps: OrphanDeps = {
  isAlive: (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === "EPERM";
    }
  },
  startMs: (pid) => processStartMs(pid),
};

/**
 * Processes from an earlier session that are STILL running. An entry counts only if its PID is alive and the OS
 * start time matches the recorded launch time, so a recycled PID (some unrelated program) is never reported or
 * stopped. Dead or mismatching entries are dropped from the file.
 */
export function findOrphans(registry: ProcessRegistry, deps: OrphanDeps = defaultOrphanDeps, exclude: Set<number> = new Set()): TrackedProcess[] {
  const orphans: TrackedProcess[] = [];
  for (const e of registry.list()) {
    if (exclude.has(e.pid)) continue; // managed by this session
    if (!deps.isAlive(e.pid)) {
      registry.remove(e.pid);
      continue;
    }
    const started = deps.startMs(e.pid);
    if (started === null || Math.abs(started - e.startedAtMs) > START_TOLERANCE_MS) {
      registry.remove(e.pid); // same PID, different process: not ours
      continue;
    }
    orphans.push(e);
  }
  return orphans;
}

export const toOrphanInfo = (p: TrackedProcess): OrphanProcess => ({ pid: p.pid, projectId: p.projectId, projectPath: p.projectPath, commandId: p.commandId, startedAt: new Date(p.startedAtMs).toISOString() });

/** Stops the verified orphans (and their child processes) and nothing else. */
export function stopOrphans(registry: ProcessRegistry, kill: (pid: number) => void, deps: OrphanDeps = defaultOrphanDeps, exclude: Set<number> = new Set()): number[] {
  const stopped: number[] = [];
  for (const o of findOrphans(registry, deps, exclude)) {
    kill(o.pid);
    registry.remove(o.pid);
    stopped.push(o.pid);
  }
  return stopped;
}
