import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import type { PortAssignment, StartCommand } from "../../../shared/types";
import type { HealthProbe } from "../../health/serviceHealth";
import { buildServicesOverview } from "../serviceOverview";
import type { ServiceProcessInfo } from "../processManager";
import { resolveServiceTarget } from "../serviceTarget";
import { isolateHome, nodeProject, restoreHome } from "../../security/__tests__/helpers";

const WEB: StartCommand = { id: "vite-dev", label: "web", command: "npm", args: [] };
const API: StartCommand = { id: "uvicorn-dev", label: "api", command: "uvicorn", args: [] };
const NOW = new Date("2024-01-01T00:10:00Z");
const asg = (id: string, d: number, a: number): PortAssignment => ({ serviceId: id, desired: d, actual: a, changed: d !== a, failed: false, reason: `port ${d} busy`, owner: null });
const proc = (id: string, over: Partial<ServiceProcessInfo> = {}): ServiceProcessInfo => ({ commandId: id, pid: 100, alive: true, startedAt: "2024-01-01T00:00:00Z", exitedAt: null, exitCode: null, signal: null, lastError: null, ...over });
const probe = (status: number | null, listening = true): HealthProbe => ({ tcp: async () => listening, http: async () => status });
const run = (processes: ServiceProcessInfo[], assignments: PortAssignment[], p = probe(200)) =>
  buildServicesOverview({ config: { startCommands: [WEB, API] }, processes, assignments, table: [{ pid: 100, ppid: 1, cpu: 1, rssKB: 1 }, { pid: 101, ppid: 100, cpu: 1, rssKB: 1 }, { pid: 102, ppid: 101, cpu: 1, rssKB: 1 }], envPlan: { items: [], warnings: ["w"] }, probe: p, now: NOW });

describe("services overview", () => {
  it("running service: pid, child processes, uptime, URL from the REAL port, and real health", async () => {
    const o = await run([proc("vite-dev")], [asg("vite-dev", 5173, 5174), asg("uvicorn-dev", 8000, 8000)]);
    expect(o.services[0]).toMatchObject({ id: "vite-dev", role: "frontend", state: "running", pid: 100, childPids: [101, 102], uptimeSeconds: 600, url: "http://localhost:5174", exitCode: null });
    expect(o.services[0].health).toMatchObject({ state: "healthy", port: 5174 });
    expect(o.services[0].assignment).toMatchObject({ desired: 5173, actual: 5174, changed: true });
    expect(o.warnings).toEqual(["w"]);
  });
  it("a service that has not started shows its PLANNED url but no health and no pid", async () => {
    const o = await run([], [asg("vite-dev", 5173, 5173), asg("uvicorn-dev", 8000, 8001)]);
    expect(o.services[1]).toMatchObject({ id: "uvicorn-dev", role: "backend", state: "stopped", pid: null, uptimeSeconds: null, url: "http://localhost:8001" });
    expect(o.services[1].health.state).toBe("stopped");
  });
  it("a crashed service says so, with exit code and reason, while its sibling runs", async () => {
    const o = await run([proc("vite-dev"), proc("uvicorn-dev", { alive: false, pid: 200, exitedAt: "2024-01-01T00:05:00Z", exitCode: 1, lastError: "Exited with code 1. The port was already in use" })], [asg("vite-dev", 5173, 5173), asg("uvicorn-dev", 8000, 8000)]);
    expect(o.services[1]).toMatchObject({ state: "crashed", exitCode: 1, pid: null, lastError: expect.stringContaining("port was already in use") });
    expect(o.services[0].state).toBe("running");
  });
  it("a service stopped on purpose is 'stopped', not 'crashed'", async () => {
    const o = await run([proc("vite-dev", { alive: false, exitedAt: "2024-01-01T00:05:00Z", exitCode: null, lastError: null })], [asg("vite-dev", 5173, 5173), asg("uvicorn-dev", 8000, 8000)]);
    expect(o.services[0].state).toBe("stopped");
  });
  it("a live process whose port is not open is 'started', and an HTTP 500 is 'unhealthy'", async () => {
    expect((await run([proc("vite-dev")], [asg("vite-dev", 5173, 5173)], probe(200, false))).services[0].health.state).toBe("started");
    expect((await run([proc("vite-dev")], [asg("vite-dev", 5173, 5173)], probe(500))).services[0].health.state).toBe("unhealthy");
  });
  it("without an assignment there is no URL and nothing is claimed healthy", async () => {
    const o = await run([proc("vite-dev")], []);
    expect(o.services[0].url).toBeNull();
    expect(o.services[0].health.state).toBe("started");
  });
});

describe("per-service IPC guard", () => {
  let home: string;
  beforeEach(() => { home = isolateHome(); });
  afterEach(restoreHome);

  it("accepts a registered project, its id and one of its own services", () => {
    const c = nodeProject(home, "ok");
    const t = resolveServiceTarget(c.projectId, c.projectPath, "s");
    expect(t.config.projectId).toBe(c.projectId);
    expect(resolveServiceTarget(c.projectId, c.projectPath).projectPath).toBe(c.projectPath);
  });
  it("rejects unknown services, mismatched ids, unregistered folders and junk input", () => {
    const a = nodeProject(home, "a"), b = nodeProject(home, "b");
    expect(() => resolveServiceTarget(a.projectId, a.projectPath, "not-a-service")).toThrow(/Unknown service/);
    expect(() => resolveServiceTarget(a.projectId, a.projectPath, "../s")).toThrow();
    expect(() => resolveServiceTarget(a.projectId, b.projectPath, "s")).toThrow(/Unknown project/); // id of one project, folder of another
    expect(() => resolveServiceTarget("nope", a.projectPath, "s")).toThrow();
    expect(() => resolveServiceTarget(a.projectId, "/etc", "s")).toThrow(/not a registered/);
    for (const bad of [undefined, null, 5, {}, ["a"]]) {
      expect(() => resolveServiceTarget(bad, a.projectPath, "s")).toThrow();
      expect(() => resolveServiceTarget(a.projectId, a.projectPath, bad as never)).toThrow();
    }
  });
  it("rejects a project whose config file is malformed", () => {
    const c = nodeProject(home, "bad");
    const file = path.join(c.projectPath, ".sgstarter", "config.json");
    const cfg = JSON.parse(fs.readFileSync(file, "utf-8"));
    cfg.startCommands = "rm -rf /";
    fs.writeFileSync(file, JSON.stringify(cfg));
    expect(() => resolveServiceTarget(c.projectId, c.projectPath, "s")).toThrow(/missing or invalid/);
  });
});
