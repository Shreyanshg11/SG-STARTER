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
export class ProcessRegistry {
  private entries = new Map<number, TrackedProcess>();

  constructor(private file: string | null) {
    if (!file) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf-8")) as TrackedProcess[];
      for (const e of Array.isArray(parsed) ? parsed : []) {
        if (e && Number.isInteger(e.pid) && typeof e.projectId === "string") this.entries.set(e.pid, e);
      }
    } catch {
      /* no file yet, or unreadable: start empty */
    }
  }

  list(): TrackedProcess[] {
    return [...this.entries.values()];
  }
  record(p: TrackedProcess): void {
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
