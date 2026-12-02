import { execFileSync } from "node:child_process";

/**
 * Kills a process and every descendant it spawned (its full process tree),
 * never anything outside that tree. This is what makes "Stop" safe to use
 * without risking every other node.exe/python.exe on the machine.
 *
 * Windows: `taskkill /PID <pid> /T /F` already kills the tree natively.
 * POSIX: there's no single built-in for this, so we walk `ps -eo pid,ppid`
 * ourselves to find every descendant, then signal each one.
 */
const MAX_PID = 0x7fffffff;

/**
 * A PID that is safe to hand to taskkill / process.kill: a real 32-bit process id. Never 0 or negatives (process groups
 * on POSIX), never 1 (init), never fractions or values no OS issues. On Windows also never 2, 3 or 4 (System and the
 * kernel-side entries): taskkill /T /F on those is refused by Windows at best, and must not even be attempted.
 */
export function isKillablePid(pid: unknown, platform: NodeJS.Platform = process.platform): pid is number {
  if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid < 2 || pid > MAX_PID) return false;
  return platform !== "win32" || pid > 4;
}

export function killProcessTree(rootPid: number, signal: NodeJS.Signals = "SIGTERM"): void {
  // Defense in depth: callers validate too, but nothing invalid may ever reach taskkill or process.kill from here.
  if (!isKillablePid(rootPid)) return;

  if (process.platform === "win32") {
    try {
      execFileSync("taskkill", ["/PID", String(rootPid), "/T", "/F"], { stdio: "ignore" });
    } catch {
      // Process may have already exited — not an error condition for a "stop" request.
    }
    return;
  }

  const pids = getDescendantPidsIncludingSelf(rootPid);
  // Kill children before parents so nothing gets orphaned mid-walk.
  for (const pid of pids.reverse()) {
    if (!isKillablePid(pid)) continue; // a malformed process-table row must not become a kill target either
    try {
      process.kill(pid, signal);
    } catch {
      // Already exited — fine.
    }
  }
}

/** Returns [rootPid, ...all descendant pids], in breadth-first discovery order. */
function getDescendantPidsIncludingSelf(rootPid: number): number[] {
  const childrenByParent = readProcessTable();
  const result: number[] = [rootPid];
  const queue: number[] = [rootPid];

  while (queue.length > 0) {
    const current = queue.shift()!;
    const children = childrenByParent.get(current) ?? [];
    for (const child of children) {
      result.push(child);
      queue.push(child);
    }
  }

  return result;
}

/** Maps parent pid -> list of child pids, read once per call from `ps`. */
function readProcessTable(): Map<number, number[]> {
  const map = new Map<number, number[]>();
  let output: string;
  try {
    output = execFileSync("ps", ["-eo", "pid,ppid"], { encoding: "utf-8" });
  } catch {
    return map;
  }

  const lines = output.trim().split("\n").slice(1); // drop header row
  for (const line of lines) {
    const [pidStr, ppidStr] = line.trim().split(/\s+/);
    const pid = Number(pidStr);
    const ppid = Number(ppidStr);
    if (!Number.isFinite(pid) || !Number.isFinite(ppid)) continue;
    const siblings = map.get(ppid) ?? [];
    siblings.push(pid);
    map.set(ppid, siblings);
  }
  return map;
}
