import { describe, it, expect, beforeEach } from "vitest";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { defaultOrphanDeps, findOrphans, processStartMs, stopOrphans, toOrphanInfo, type OrphanDeps } from "../orphans";
import { ProcessRegistry, type TrackedProcess } from "../processRegistry";
import { descendantsOf, parsePs, parseWindowsCsv, readProcessTable, treeUsage, type ProcRow } from "../processTable";
import { killProcessTree } from "../processTree";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const tp = (pid: number, startedAtMs = 1_000_000): TrackedProcess => ({ projectId: "p", projectPath: "/x", commandId: "web", pid, startedAtMs });
let file: string;
beforeEach(() => { file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "sgreg-")), "running.json"); });

describe("process registry", () => {
  it("persists across instances (a new session sees the last session's processes)", () => {
    const a = new ProcessRegistry(file);
    a.record(tp(111)); a.record(tp(222));
    a.remove(111);
    expect(new ProcessRegistry(file).list().map((p) => p.pid)).toEqual([222]);
  });
  it("tolerates a missing, corrupt or hostile file", () => {
    expect(new ProcessRegistry(file).list()).toEqual([]);
    fs.writeFileSync(file, "{not json");
    expect(new ProcessRegistry(file).list()).toEqual([]);
    fs.writeFileSync(file, JSON.stringify([{ pid: "1; rm -rf /" }, null, 5, { pid: 9, projectId: "p", projectPath: "/", commandId: "c", startedAtMs: 1 }]));
    expect(new ProcessRegistry(file).list().map((p) => p.pid)).toEqual([9]);
  });
  it("works without a file (in-memory)", () => {
    const r = new ProcessRegistry(null);
    r.record(tp(4321));
    expect(r.list()).toHaveLength(1);
  });
});

describe("orphan detection (only verified, previously launched processes)", () => {
  const deps = (aliveSet: number[], start: Record<number, number | null>): OrphanDeps => ({ isAlive: (p) => aliveSet.includes(p), startMs: (p) => start[p] ?? null });

  it("alive and started when we launched it → an orphan", () => {
    const r = new ProcessRegistry(file); r.record(tp(10, 1_000_000));
    expect(findOrphans(r, deps([10], { 10: 1_003_000 })).map((o) => o.pid)).toEqual([10]);
  });
  it("dead processes are dropped from the file", () => {
    const r = new ProcessRegistry(file); r.record(tp(10));
    expect(findOrphans(r, deps([], {}))).toEqual([]);
    expect(new ProcessRegistry(file).list()).toEqual([]);
  });
  it("a recycled PID (alive, but started at a different time) is NOT ours: not reported, dropped", () => {
    const r = new ProcessRegistry(file); r.record(tp(10, 1_000_000));
    expect(findOrphans(r, deps([10], { 10: 1_000_000 + 3_600_000 }))).toEqual([]);
    expect(r.list()).toEqual([]);
  });
  it("an unknown start time is not trusted", () => {
    const r = new ProcessRegistry(file); r.record(tp(10));
    expect(findOrphans(r, deps([10], { 10: null }))).toEqual([]);
  });
  it("this session's own processes are skipped and kept", () => {
    const r = new ProcessRegistry(file); r.record(tp(10)); r.record(tp(11));
    expect(findOrphans(r, deps([10, 11], { 10: 1_000_000, 11: 1_000_000 }), new Set([10])).map((o) => o.pid)).toEqual([11]);
    expect(r.list().map((p) => p.pid).sort()).toEqual([10, 11]);
  });
  it("stopOrphans kills exactly the verified ones; an unrelated live PID is never touched", () => {
    const r = new ProcessRegistry(file); r.record(tp(10)); r.record(tp(12, 1_000_000));
    const killed: number[] = [];
    const stopped = stopOrphans(r, (pid) => killed.push(pid), deps([10, 12, 999], { 10: 1_000_000, 12: 9_999_999_999, 999: 1_000_000 }));
    expect(stopped).toEqual([10]);
    expect(killed).toEqual([10]); // 12 was a recycled pid, 999 was never ours
    expect(r.list()).toEqual([]);
  });
  it("describes an orphan for the UI", () => {
    expect(toOrphanInfo(tp(5, 0))).toEqual({ pid: 5, projectId: "p", projectPath: "/x", commandId: "web", startedAt: "1970-01-01T00:00:00.000Z" });
  });
});

describe("process start time", () => {
  it("POSIX: elapsed seconds from ps", () => expect(processStartMs(5, () => "  125\n", "linux", 1_000_000)).toBe(1_000_000 - 125_000));
  it("Windows: ISO time from PowerShell", () => expect(processStartMs(5, () => "2024-05-01T10:00:00.0000000Z\r\n", "win32")).toBe(Date.parse("2024-05-01T10:00:00Z")));
  it("unreadable output or a failed command → null", () => {
    expect(processStartMs(5, () => "garbage", "linux")).toBeNull();
    expect(processStartMs(5, () => null, "win32")).toBeNull();
  });
});

describe.skipIf(process.platform === "win32")("real leftover process (Linux/macOS)", () => {
  const launch = () => {
    const child = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { detached: true, stdio: "ignore" });
    child.unref();
    return child;
  };
  const isAlive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

  it("a process SG Starter launched earlier is found by a new session and stopped; nothing else is", async () => {
    const mine = launch(), stranger = launch();
    try {
      new ProcessRegistry(file).record(tp(mine.pid!, Date.now())); // "the previous session"
      const next = new ProcessRegistry(file); // "the new session"
      expect(findOrphans(next, defaultOrphanDeps).map((o) => o.pid)).toEqual([mine.pid]);
      stopOrphans(next, (pid) => killProcessTree(pid, "SIGKILL"), defaultOrphanDeps);
      for (let i = 0; i < 50 && isAlive(mine.pid!); i++) await sleep(50);
      expect(isAlive(mine.pid!)).toBe(false);
      expect(isAlive(stranger.pid!)).toBe(true); // never in the registry, never touched
    } finally {
      for (const c of [mine, stranger]) try { process.kill(c.pid!, "SIGKILL"); } catch { /* gone */ }
    }
  });
  it("a PID whose recorded start time does not match the real process is treated as someone else's", async () => {
    const other = launch();
    try {
      const r = new ProcessRegistry(file);
      r.record(tp(other.pid!, Date.now() - 3 * 3_600_000));
      expect(findOrphans(r, defaultOrphanDeps)).toEqual([]);
      expect(isAlive(other.pid!)).toBe(true);
    } finally {
      process.kill(other.pid!, "SIGKILL");
    }
  });
});

describe("process table and process trees", () => {
  const PS = "    1     0  0.0  1200\n  100     1 12.5 51200\n  101   100  3.5 20480\n  200     1  0.1  1000\nbad line\n";
  it("parses ps and PowerShell output", () => {
    expect(parsePs(PS)).toContainEqual({ pid: 101, ppid: 100, cpu: 3.5, rssKB: 20480 });
    expect(parsePs(PS)).toHaveLength(4);
    expect(parseWindowsCsv("100,1,52428800\r\n101,100,20971520\r\nbad\r\n")).toEqual([
      { pid: 100, ppid: 1, cpu: null, rssKB: 51200 }, { pid: 101, ppid: 100, cpu: null, rssKB: 20480 },
    ]);
  });
  it("readProcessTable uses ps on POSIX and PowerShell on Windows (wmic is gone from current Windows 11)", () => {
    const seen: string[] = [];
    readProcessTable("linux", (c) => (seen.push(c), PS));
    readProcessTable("win32", (c) => (seen.push(c), "1,0,100"));
    expect(seen).toEqual(["ps", "powershell"]);
    expect(readProcessTable("linux", () => { throw new Error("no ps"); })).toEqual([]);
  });
  it("descendants include children of children, ignore unrelated processes, survive cycles and missing roots", () => {
    const rows = parsePs(PS);
    expect(descendantsOf(rows, [100]).sort()).toEqual([100, 101]);
    expect(descendantsOf(rows, [999])).toEqual([]);
    const cyc: ProcRow[] = [{ pid: 20, ppid: 21, cpu: 0, rssKB: 0 }, { pid: 21, ppid: 20, cpu: 0, rssKB: 0 }];
    expect(descendantsOf(cyc, [20]).sort()).toEqual([20, 21]);
  });
  it("usage is summed over the whole tree (a launcher such as npm is not the server it starts)", () => {
    expect(treeUsage(parsePs(PS), [100])).toEqual({ cpuPercent: 16, memoryMB: 70, pids: expect.arrayContaining([100, 101]) });
    expect(treeUsage(parseWindowsCsv("100,1,52428800"), [100]).cpuPercent).toBeNull(); // unknown, not a fake 0
  });
  it.skipIf(process.platform === "win32")("finds a real child process", async () => {
    const parent = spawn(process.execPath, ["-e", `require("child_process").spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{stdio:"ignore"});setInterval(()=>{},1000)`], { stdio: "ignore" });
    try {
      let tree: number[] = [];
      for (let i = 0; i < 40 && tree.length < 2; i++) { await sleep(75); tree = descendantsOf(readProcessTable(), [parent.pid!]); }
      expect(tree.length).toBe(2);
    } finally {
      killProcessTree(parent.pid!, "SIGKILL");
    }
  });
});
