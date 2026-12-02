import * as fs from "node:fs";
import * as path from "node:path";

export interface TrackedProcess {
  projectId: string;
  projectPath: string;
  commandId: string;
  pid: number;
  /** when SG Starter launched it; compared with the OS start time so a reused PID is never mistaken for it */
  startedAtMs: number;
}

/**
 * The processes SG Starter has launched, kept on disk so that after a crash or a forced quit the leftovers can be
 * found again. Only entries in this file can ever be stopped as "orphans".
 */
/**
 * Never a PID that could hit more than one program or the system itself: 0 and negative values address whole process
 * groups on POSIX, 1 is init (and the idle/system side of the table elsewhere), and non-integers or values beyond a
 * 32-bit PID are garbage. None of these may ever be tracked, so none can reach a kill call.
 */
const MIN_PID = 2;
const MAX_PID = 0x7fffffff;
const isPid = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= MIN_PID && (n as number) <= MAX_PID;
const isTracked = (e: unknown): e is TrackedProcess => {
  const t = e as Partial<TrackedProcess> | null;
  return !!t && typeof t === "object" && isPid(t.pid) &&
    typeof t.projectId === "string" && typeof t.projectPath === "string" && typeof t.commandId === "string" &&
    typeof t.startedAtMs === "number" && Number.isFinite(t.startedAtMs);
};

export class ProcessRegistry {
  private entries = new Map<number, TrackedProcess>();

  constructor(private file: string | null) {
    if (!file) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf-8")) as TrackedProcess[];
      for (const e of Array.isArray(parsed) ? parsed : []) {
        if (isTracked(e)) this.entries.set(e.pid, e);
      }
    } catch {
      /* no file yet, or unreadable: start empty */
    }
  }

  list(): TrackedProcess[] {
    return [...this.entries.values()];
  }
  record(p: TrackedProcess): void {
    if (!isPid(p.pid)) return; // the in-process caller is typed; a PID that could address a process group or the system (< 2) is refused here
    this.entries.set(p.pid, p);
    this.save();
  }
  remove(pid: number): void {
    if (this.entries.delete(pid)) this.save();
  }

  private save(): void {
    if (!this.file) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.list()), "utf-8");
      fs.renameSync(tmp, this.file);
    } catch {
      /* bookkeeping only; never break a launch because of it */
    }
  }
}
