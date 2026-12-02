import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { StartCommand } from "../../../shared/types";
import { explainExit } from "../explainExit";
import { ProcessManager, type ProcessRecorder } from "../processManager";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (fn: () => boolean, ms = 4000) => { const end = Date.now() + ms; while (!fn() && Date.now() < end) await sleep(40); return fn(); };

let dir: string;
let pm: ProcessManager;
let recorded: { pid: number; projectId: string; commandId: string }[];
let removed: number[];
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "sgsvc-"));
  recorded = [];
  removed = [];
  const rec: ProcessRecorder = { record: (p) => recorded.push(p), remove: (pid) => removed.push(pid) };
  pm = new ProcessManager(rec);
});
afterEach(async () => { pm.stopAll(); await sleep(60); });

/** A long-running node process that writes its pid to <id>.pid. `body` runs first (e.g. to crash). */
const svc = (id: string, body = ""): StartCommand => ({
  id, label: id, command: process.execPath,
  args: ["-e", `${body}require("fs").writeFileSync(${JSON.stringify(path.join(dir, `${id}.pid`))}, String(process.pid)); setInterval(()=>{},1000)`],
});
const pidOf = async (id: string): Promise<number> => {
  const f = path.join(dir, `${id}.pid`);
  expect(await until(() => fs.existsSync(f) && fs.readFileSync(f, "utf-8") !== "")).toBe(true);
  return Number(fs.readFileSync(f, "utf-8"));
};
const info = (id: string) => pm.getServices("p").find((s) => s.commandId === id)!;

describe("services of one project are controlled individually", () => {
  it("starts several services and reports each one's pid and state", async () => {
    pm.start("p", dir, [svc("web"), svc("api")]);
    await pidOf("web"); await pidOf("api");
    expect(pm.getServices("p").map((s) => [s.commandId, s.alive]).sort()).toEqual([["api", true], ["web", true]]);
    expect(pm.getStatus("p")).toBe("running");
    expect(pm.hasLiveService("p", "web")).toBe(true);
    expect(new Set(pm.getPids("p")).size).toBe(2);
  });

  it("stopping one service leaves the others untouched and the project running (no false crash)", async () => {
    pm.start("p", dir, [svc("web"), svc("api")]);
    const web = await pidOf("web"), api = await pidOf("api");
    expect(pm.stopService("p", "web")).toBe(true);
    expect(await until(() => !alive(web))).toBe(true);
    expect(alive(api)).toBe(true);
    expect(pm.getStatus("p")).toBe("running");
    expect(info("web").lastError).toBeNull();
    expect(info("api").alive).toBe(true);
  });

  it("stopping a service that is not running does nothing and says so", async () => {
    pm.start("p", dir, [svc("web")]);
    await pidOf("web");
    expect(pm.stopService("p", "nope")).toBe(false);
    expect(pm.stopService("nope", "web")).toBe(false);
    pm.stopService("p", "web");
    expect(pm.stopService("p", "web")).toBe(false);
  });

  it("a service that is already running is never launched a second time", async () => {
    pm.start("p", dir, [svc("web")]);
    const first = await pidOf("web");
    expect(pm.startService("p", dir, svc("web"))).toBe(false);
    pm.start("p", dir, [svc("web")]);
    await sleep(200);
    expect(pm.getServices("p")).toHaveLength(1);
    expect(info("web").pid).toBe(first);
    expect(recorded.filter((r) => r.commandId === "web")).toHaveLength(1);
  });

  it("restart = stop then start: a new pid, the old one gone, never two running", async () => {
    pm.start("p", dir, [svc("web")]);
    const old = await pidOf("web");
    fs.rmSync(path.join(dir, "web.pid"));
    pm.stopService("p", "web");
    expect(pm.startService("p", dir, svc("web"))).toBe(true); // a service being stopped does not count as running
    const fresh = await pidOf("web");
    expect(fresh).not.toBe(old);
    expect(await until(() => !alive(old))).toBe(true);
    expect(pm.getServices("p").filter((s) => s.alive)).toHaveLength(1);
  });

  it("starting the project again only restarts what crashed; the healthy sibling keeps its process", async () => {
    pm.start("p", dir, [svc("web"), svc("api", "process.exit(3);")]);
    const web = await pidOf("web");
    expect(await until(() => info("api").exitCode === 3)).toBe(true);
    expect(pm.getStatus("p")).toBe("error");
    pm.start("p", dir, [svc("web"), svc("api")]);
    await pidOf("api");
    expect(info("web").pid).toBe(web);
    expect(pm.getServices("p").filter((s) => s.alive)).toHaveLength(2);
    expect(pm.getStatus("p")).toBe("running");
  });

  it("stop() ends everything, and a start right after it launches fresh processes", async () => {
    pm.start("p", dir, [svc("web"), svc("api")]);
    const [w, a] = [await pidOf("web"), await pidOf("api")];
    pm.stop("p");
    expect(pm.getStatus("p")).toBe("stopped");
    fs.rmSync(path.join(dir, "web.pid"));
    pm.start("p", dir, [svc("web")]);
    const fresh = await pidOf("web");
    expect(fresh).not.toBe(w);
    expect(await until(() => !alive(w) && !alive(a))).toBe(true);
  });

  it("other projects are never affected", async () => {
    pm.start("p", dir, [svc("web")]);
    pm.start("q", dir, [svc("other")]);
    const other = await pidOf("other");
    await pidOf("web");
    pm.stop("p");
    await sleep(300);
    expect(alive(other)).toBe(true);
    expect(pm.getStatus("q")).toBe("running");
  });
});

describe("why a service stopped", () => {
  it("port already in use: exit code, explanation, project marked as error while siblings run", async () => {
    pm.start("p", dir, [svc("web"), svc("api", "console.error('Error: listen EADDRINUSE: address already in use :::8000');process.exit(1);")]);
    await pidOf("web");
    expect(await until(() => info("api").lastError !== null)).toBe(true);
    expect(info("api")).toMatchObject({ alive: false, exitCode: 1 });
    expect(info("api").lastError).toMatch(/port was already in use.*Restart to pick a new port/);
    expect(info("web").alive).toBe(true);
    expect(pm.getStatus("p")).toBe("error");
  });
  it("a spawn failure is recorded as such", async () => {
    pm.start("p", dir, [{ id: "x", label: "x", command: "definitely-not-a-real-tool-xyz", args: [] }]);
    expect(await until(() => info("x")?.lastError !== null && info("x")?.lastError !== undefined)).toBe(true);
    expect(info("x").lastError).toMatch(/Failed to start|Exited with code/);
  });
  it("a stopped service has no error, and records when and how it ended", async () => {
    pm.start("p", dir, [svc("web")]);
    await pidOf("web");
    pm.stopService("p", "web");
    expect(await until(() => info("web").exitedAt !== null)).toBe(true);
    expect(info("web").lastError).toBeNull();
    expect(Date.parse(info("web").startedAt)).toBeLessThanOrEqual(Date.parse(info("web").exitedAt!));
  });
});

describe("secrets in program output", () => {
  it("never reach the log events, the saved tail or the error message", async () => {
    const logs: string[] = [];
    pm.on("log", (l) => logs.push(l.chunk));
    const body = `console.log("DATABASE_PASSWORD=hunter2hunter2 and https://bob:s3cretPass@db.example.com/x");console.error("token ghp_abcdefghijklmnopqrstuvwxyz0123456789");process.exit(1);`;
    pm.start("p", dir, [svc("leaky", body)]);
    expect(await until(() => info("leaky")?.lastError !== null && info("leaky")?.lastError !== undefined)).toBe(true);
    const all = logs.join("\n") + (info("leaky").lastError ?? "");
    for (const secret of ["hunter2hunter2", "s3cretPass", "ghp_abcdefghij"]) expect(all).not.toContain(secret);
    expect(all).toContain("***");
  });
});

describe("bookkeeping for crash recovery", () => {
  it("every launched pid is recorded, and removed when the process exits", async () => {
    pm.start("p", dir, [svc("web")]);
    const pid = await pidOf("web");
    expect(recorded).toEqual([expect.objectContaining({ projectId: "p", commandId: "web" })]);
    expect(recorded[0].pid).toBeGreaterThan(0);
    pm.stop("p");
    expect(await until(() => !alive(pid) && removed.length > 0)).toBe(true);
    expect(removed).toContain(recorded[0].pid);
  });
  it("allPids covers every project (so this session's own processes are never called orphans)", async () => {
    pm.start("p", dir, [svc("web")]);
    pm.start("q", dir, [svc("other")]);
    await pidOf("web"); await pidOf("other");
    expect(pm.allPids()).toHaveLength(2);
  });
});

describe("explainExit", () => {
  it.each([
    ["EADDRINUSE", ["Error: listen EADDRINUSE :::3000"], /Restart to pick a new port/],
    ["python address in use", ["OSError: [Errno 98] Address already in use"], /port was already in use/],
    ["windows port", ["Only one usage of each socket address"], /port was already in use/],
    ["python module", ["ModuleNotFoundError: No module named 'flask'"], /Python package is missing/],
    ["node module", ["Error: Cannot find module 'express'"], /Node package is missing/],
    ["permission", ["EACCES: permission denied"], /permissions/],
  ])("%s", (_n, tail, re) => expect(explainExit(1, null, tail)).toMatch(re));
  it("falls back to the last output lines, with secrets masked, and handles signals", () => {
    expect(explainExit(2, null, ["a", "b", "c", "d"])).toBe("Exited with code 2. Last output: b | c | d");
    expect(explainExit(1, null, ["DB_PASSWORD=hunter2hunter2"])).not.toContain("hunter2");
    expect(explainExit(null, "SIGKILL", [])).toBe("Stopped by signal SIGKILL.");
    expect(explainExit(0, null, [])).toBe("Exited with code 0.");
  });
});
