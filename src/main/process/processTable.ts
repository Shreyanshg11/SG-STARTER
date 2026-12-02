import { execFileSync } from "node:child_process";

export interface ProcRow {
  pid: number;
  ppid: number;
  /** null where the platform cannot report it cheaply (Windows) */
  cpu: number | null;
  rssKB: number | null;
}

const num = (s: string | undefined) => (s !== undefined && s !== "" && Number.isFinite(Number(s)) ? Number(s) : null);

/** `ps -eo pid=,ppid=,pcpu=,rss=` */
export function parsePs(out: string): ProcRow[] {
  const rows: ProcRow[] = [];
  for (const line of out.split("\n")) {
    const [pid, ppid, cpu, rss] = line.trim().split(/\s+/);
    if (num(pid) === null || num(ppid) === null) continue;
    rows.push({ pid: Number(pid), ppid: Number(ppid), cpu: num(cpu), rssKB: num(rss) });
  }
  return rows;
}

/** Lines of `pid,parentPid,workingSetBytes` from PowerShell/CIM (wmic is gone from current Windows 11). */
export function parseWindowsCsv(out: string): ProcRow[] {
  const rows: ProcRow[] = [];
  for (const line of out.split(/\r?\n/)) {
    const [pid, ppid, ws] = line.trim().split(",");
    if (num(pid) === null || num(ppid) === null) continue;
    const bytes = num(ws);
    rows.push({ pid: Number(pid), ppid: Number(ppid), cpu: null, rssKB: bytes === null ? null : bytes / 1024 });
  }
  return rows;
}

export function readProcessTable(platform: NodeJS.Platform = process.platform, exec: (c: string, a: string[]) => string = (c, a) => execFileSync(c, a, { encoding: "utf-8", timeout: 10_000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 })): ProcRow[] {
  try {
    if (platform === "win32") {
      return parseWindowsCsv(exec("powershell", ["-NoProfile", "-NonInteractive", "-Command", 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId),$($_.ParentProcessId),$($_.WorkingSetSize)" }']));
    }
    return parsePs(exec("ps", ["-eo", "pid=,ppid=,pcpu=,rss="]));
  } catch {
    return [];
  }
}

/** [root, ...every descendant], for each root that still exists in the table. */
export function descendantsOf(rows: ProcRow[], roots: number[]): number[] {
  const children = new Map<number, number[]>();
  for (const r of rows) children.set(r.ppid, [...(children.get(r.ppid) ?? []), r.pid]);
  const seen = new Set<number>();
  const queue = roots.filter((r) => rows.some((x) => x.pid === r));
  while (queue.length) {
    const p = queue.shift()!;
    if (seen.has(p)) continue;
    seen.add(p);
    queue.push(...(children.get(p) ?? []));
  }
  return [...seen];
}

/** CPU and memory summed over each root's whole tree (the launcher, such as npm, is not the server). */
export function treeUsage(rows: ProcRow[], roots: number[]): { cpuPercent: number | null; memoryMB: number; pids: number[] } {
  const pids = descendantsOf(rows, roots);
  const set = new Set(pids);
  const mine = rows.filter((r) => set.has(r.pid));
  const cpus = mine.map((r) => r.cpu).filter((c): c is number => c !== null);
  return {
    cpuPercent: cpus.length ? Math.round(cpus.reduce((a, b) => a + b, 0) * 10) / 10 : null,
    memoryMB: Math.round(mine.reduce((a, r) => a + (r.rssKB ?? 0), 0) / 1024),
    pids,
  };
}
