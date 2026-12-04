import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { ProcessRegistry, type TrackedProcess } from "../processRegistry";
import { findOrphans, stopOrphans, type OrphanDeps } from "../orphans";
import { startablePinned } from "../../security/startGate";
import { killPid } from "../../extras/portInspector";
import { reviewAndApprove } from "../../security/approval";
import { readProjectConfig } from "../../config/projectConfig";
import { loadLegacy, materialize, INVALID_MUTATIONS } from "../../config/__tests__/legacyFixtures";
import { fakeDialog, isolateHome, restoreHome } from "../../security/__tests__/helpers";

const tp = (pid: number, over: Partial<TrackedProcess> = {}): TrackedProcess => ({ projectId: "p", projectPath: "/p", commandId: "web", pid, startedAtMs: 1_000_000, ...over });
const fileWith = (content: string | Buffer): string => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "sg-run-")), "running.json");
  fs.writeFileSync(f, content);
  return f;
};
/** Injected OS: which PIDs are alive and when each started. Nothing real is ever signalled in these tests. */
const os_ = (alive: number[], start: Record<number, number | null>): OrphanDeps => ({ isAlive: (p) => alive.includes(p), startMs: (p) => start[p] ?? null });

describe("running.json: missing, empty, corrupt and hostile files", () => {
  it.each([
    ["missing", null],
    ["empty", ""],
    ["not JSON", "{ nope"],
    ["a JSON object, not a list", '{"pid":123}'],
    ["the string 'null'", "null"],
    ["a BOM and garbage", "\uFEFF%%%"],
  ])("%s: starts with nothing tracked and never throws", (_n, content) => {
    const f = content === null ? path.join(os.tmpdir(), "sg-no-such", "running.json") : fileWith(content);
    expect(new ProcessRegistry(f).list()).toEqual([]);
  });

  it("only plausible, complete entries survive; PIDs that could address a process group never do", () => {
    const hostile = [null, 5, "x", [], {}, { pid: "123", projectId: "p" }, tp(0), tp(1), tp(-1), tp(-4242), tp(1.5), tp(2 ** 40), { ...tp(7), projectId: 9 }, { ...tp(8), startedAtMs: "soon" }, { ...tp(9), commandId: undefined }, { ...tp(10), projectPath: undefined }];
    const good = tp(4321);
    const reg = new ProcessRegistry(fileWith(JSON.stringify([...hostile, good])));
    expect(reg.list()).toEqual([good]);
  });

  it("record() refuses 0 and negative PIDs and never writes them to disk", () => {
    const f = fileWith("[]");
    const reg = new ProcessRegistry(f);
    reg.record(tp(0)); reg.record(tp(1)); reg.record(tp(-1)); reg.record(tp(NaN as never)); reg.record(tp(4321));
    expect(reg.list().map((e) => e.pid)).toEqual([4321]);
    expect(JSON.parse(fs.readFileSync(f, "utf-8")).map((e: TrackedProcess) => e.pid)).toEqual([4321]);
  });
});

describe("PID 1 and the system PIDs can never be tracked, listed or stopped", () => {
  const everythingAlive: OrphanDeps = { isAlive: () => true, startMs: () => 1_000_000 }; // even a perfect "start time match" must not matter

  it("loading running.json drops PID 1 (and 0, negatives, fractions, out-of-range) but keeps the smallest valid PID", () => {
    const reg = new ProcessRegistry(fileWith(JSON.stringify([tp(1), tp(0), tp(-1), tp(1.5), tp(2 ** 31), tp(2), tp(3000)])));
    expect(reg.list().map((e) => e.pid).sort((a, b) => a - b)).toEqual([2, 3000]);
  });

  it("record() rejects PID 1 and never writes it to disk", () => {
    const f = fileWith("[]");
    const reg = new ProcessRegistry(f);
    reg.record(tp(1));
    expect(reg.list()).toEqual([]);
    expect(JSON.parse(fs.readFileSync(f, "utf-8"))).toEqual([]);
    reg.record(tp(3000));
    expect(JSON.parse(fs.readFileSync(f, "utf-8")).map((e: TrackedProcess) => e.pid)).toEqual([3000]);
  });

  it("PID 1 from a file or from record() never reaches the termination callback, even when the OS says everything is alive and matching", () => {
    const reg = new ProcessRegistry(fileWith(JSON.stringify([tp(1), tp(4400)])));
    reg.record(tp(1));
    const killed: number[] = [];
    expect(findOrphans(reg, everythingAlive).map((o) => o.pid)).toEqual([4400]);
    expect(stopOrphans(reg, (p) => killed.push(p), everythingAlive)).toEqual([4400]);
    expect(killed).toEqual([4400]);
    expect(killed).not.toContain(1);
  });

  it("a registry holding only PID 1 stops nothing at all", () => {
    const reg = new ProcessRegistry(fileWith(JSON.stringify([tp(1)])));
    reg.record(tp(1));
    const killed: number[] = [];
    expect(stopOrphans(reg, (p) => killed.push(p), everythingAlive)).toEqual([]);
    expect(killed).toEqual([]);
  });

  it("the port-kill path refuses system PIDs before it looks anything up or kills", async () => {
    for (const pid of [1, 0, -1, 2, 4, 1.5, NaN]) expect(await killPid(pid)).toEqual({ ok: false, error: "Invalid PID." });
  });

  it("orphans:stop takes no input from the window and stops only what the registry verified", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../../ipcServices.ts"), "utf-8");
    expect(src).toMatch(/ipcMain\.handle\("orphans:stop", \(\) =>/);
    expect(src).toContain("stopOrphans(d.registry, (pid) => killProcessTree(pid");
  });

  it("every call to killProcessTree is a known, reviewed one (a new kill path must update this test)", () => {
    const root = path.resolve(__dirname, "../..");
    const callers: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) { if (e.name !== "__tests__") walk(full); continue; }
        if (e.name.endsWith(".ts") && e.name !== "processTree.ts" && /killProcessTree\(/.test(fs.readFileSync(full, "utf-8"))) callers.push(path.relative(root, full).replace(/\\/g, "/"));
      }
    };
    walk(root);
    expect(callers.sort()).toEqual(["extras/portInspector.ts", "extras/tunnelManager.ts", "ipcServices.ts", "process/processManager.ts"]);
  });
});

describe("orphan detection and stopping: only verified, previously launched processes", () => {
  it("stale entries (dead PID) are dropped and never stopped", () => {
    const reg = new ProcessRegistry(null); reg.record(tp(500));
    const killed: number[] = [];
    expect(stopOrphans(reg, (p) => killed.push(p), os_([], {}))).toEqual([]);
    expect(killed).toEqual([]);
    expect(reg.list()).toEqual([]);
  });

  it("a recycled PID (alive, but started at a different time or unknown) is dropped and never stopped", () => {
    const reg = new ProcessRegistry(null); reg.record(tp(600)); reg.record(tp(601));
    const killed: number[] = [];
    stopOrphans(reg, (p) => killed.push(p), os_([600, 601], { 600: 1_000_000 + 60 * 60 * 1000, 601: null }));
    expect(killed).toEqual([]);
    expect(reg.list()).toEqual([]);
  });

  it("only the verified entry is stopped; an unrelated live process that is not in the registry is never touched", () => {
    const reg = new ProcessRegistry(null); reg.record(tp(700)); reg.record(tp(701, { startedAtMs: 5 }));
    const killed: number[] = [];
    const deps = os_([700, 701, 4242], { 700: 1_000_000, 701: 999_999_999, 4242: 1_000_000 });
    expect(stopOrphans(reg, (p) => killed.push(p), deps)).toEqual([700]);
    expect(killed).toEqual([700]);
    expect(killed).not.toContain(4242);
  });

  it("processes managed in this session are excluded even if their PID is in the file", () => {
    const reg = new ProcessRegistry(null); reg.record(tp(800));
    const killed: number[] = [];
    stopOrphans(reg, (p) => killed.push(p), os_([800], { 800: 1_000_000 }), new Set([800]));
    expect(killed).toEqual([]);
  });

  it("a hostile file with 0, negative and fractional PIDs next to one verified process stops only the verified one", () => {
    const f = fileWith(JSON.stringify([tp(0), tp(-1), tp(1.5), tp(900)]));
    const reg = new ProcessRegistry(f);
    const killed: number[] = [];
    const everythingAlive: OrphanDeps = { isAlive: () => true, startMs: () => 1_000_000 };
    stopOrphans(reg, (p) => killed.push(p), everythingAlive);
    expect(killed).toEqual([900]);
  });

  it("findOrphans lists without stopping anything (listing at startup is read-only for processes)", () => {
    const reg = new ProcessRegistry(null); reg.record(tp(950));
    expect(findOrphans(reg, os_([950], { 950: 1_000_000 })).map((o) => o.pid)).toEqual([950]);
  });
});

describe("startup and trust: nothing unapproved or invalid can start", () => {
  let home: string;
  beforeEach(() => { home = isolateHome(); });
  afterEach(restoreHome);
  const pinned = (name: string, tag: string) => {
    const { dir } = materialize(home, loadLegacy(name), tag);
    const c = JSON.parse(fs.readFileSync(path.join(dir, ".sgstarter", "config.json"), "utf-8"));
    c.pinned = true;
    fs.writeFileSync(path.join(dir, ".sgstarter", "config.json"), JSON.stringify(c, null, 2));
    return { dir, entry: { projectId: c.projectId, projectPath: dir, projectName: c.projectName, frameworkId: c.frameworkId, displayName: c.displayName, pinned: true, lastRunAt: null, createdAt: c.createdAt } };
  };

  it("pinned 0.2.0 projects are only auto-started once approved; unapproved ones are listed for review, not started", async () => {
    const a = pinned("linux-react-vite.json", "-a"), b = pinned("linux-express.json", "-b");
    expect(startablePinned([a.entry, b.entry])).toEqual({ startable: [], needReview: [a.entry, b.entry] });
    await reviewAndApprove(a.dir, fakeDialog(1).show);
    const r = startablePinned([a.entry, b.entry]);
    expect(r.startable).toEqual([a.entry]);
    expect(r.needReview).toEqual([b.entry]);
  });

  it.each(INVALID_MUTATIONS)("an approved pinned project whose config became invalid (%s) is neither started nor offered for approval", async (_n, mutate) => {
    const a = pinned("linux-react-vite.json", "-x");
    await reviewAndApprove(a.dir, fakeDialog(1).show);
    const file = path.join(a.dir, ".sgstarter", "config.json");
    const c = JSON.parse(fs.readFileSync(file, "utf-8")); mutate(c);
    fs.writeFileSync(file, JSON.stringify(c));
    expect(startablePinned([a.entry])).toEqual({ startable: [], needReview: [] });
    expect(readProjectConfig(a.dir)).not.toBeNull();
  });

  it("an unreadable or missing config is skipped, not started", () => {
    expect(startablePinned([{ projectId: "i", projectPath: path.join(home, "gone"), projectName: "g", frameworkId: "f", displayName: "F", pinned: true, lastRunAt: null, createdAt: "" }])).toEqual({ startable: [], needReview: [] });
  });
});
