import { describe, it, expect } from "vitest";
import type { InstallStep, PortAssignment, PortUsage, ProjectConfig, StartCommand } from "../../../shared/types";
import { maskEnvText, isSecretKey } from "../../../shared/maskEnv";
import { buildAboutInfo } from "../../about";
import { allocatePorts } from "../../ports/allocator";
import { buildPortsOverview } from "../../ports/portsOverview";
import { buildRunningOverview } from "../../process/runningOverview";
import { buildSetupPlan, type SetupDeps } from "../setupPlan";

const cmd = (id: string, command: string, args: string[], cwd?: string): StartCommand => ({ id, label: id, command, args, ...(cwd ? { cwd } : {}) });
const config = (over: Partial<ProjectConfig> = {}): ProjectConfig => ({
  projectId: "p", projectPath: "/proj", projectName: "demo", frameworkId: "react-vite", displayName: "React + Vite", ports: [5173], pinned: false, lastRunAt: null, createdAt: "", terminalPreference: "integrated",
  installSteps: [{ id: "npm-install", label: "Install packages (npm)", command: "npm", args: ["install"] }],
  startCommands: [cmd("vite-dev", "npm", ["run", "dev"])], ...over,
});
const deps = (o: Partial<SetupDeps> = {}): SetupDeps => ({
  checkTools: () => [{ tool: "Git", installed: true, version: "2" }, { tool: "npm", installed: true, version: "10" }],
  pendingSteps: (c) => c.installSteps,
  allocate: (c) => allocatePorts(c.startCommands.map((s, i) => ({ serviceId: s.id, desired: c.ports[i] ?? null })), { isAvailable: async () => true, ownerOf: async () => null }),
  envTargets: () => [],
  trust: () => ({ state: "review", installScripts: false }),
  ...o,
});

describe("setup plan: what the user should know before Start", () => {
  it("a normal project: pending install in restricted mode, the exact commands, free ports, nothing blocking", async () => {
    const p = await buildSetupPlan(config(), deps());
    expect(p.installSteps).toEqual([expect.objectContaining({ id: "npm-install", state: "restricted", command: "npm install", note: expect.stringContaining("npm install --ignore-scripts") })]);
    expect(p.startCommands).toEqual(["npm run dev"]);
    expect(p.ports[0]).toMatchObject({ actual: 5173, changed: false });
    expect(p.ready).toBe(true);
    expect(p.blockers).toEqual([]);
    expect(p.trust).toEqual({ state: "review", installScripts: false });
  });
  it("with install scripts approved the step is plain 'pending'; already-installed steps are 'done'", async () => {
    const approved = await buildSetupPlan(config(), deps({ trust: () => ({ state: "trusted", installScripts: true }) }));
    expect(approved.installSteps[0].state).toBe("pending");
    const done = await buildSetupPlan(config(), deps({ pendingSteps: () => [] }));
    expect(done.installSteps[0]).toMatchObject({ state: "done", note: "Already installed." });
  });
  it("steps that cannot be restricted are shown as blocked and listed as blockers", async () => {
    const poetry: InstallStep = { id: "poetry-install", label: "poetry install", command: "poetry", args: ["install", "--no-root"] };
    const p = await buildSetupPlan(config({ installSteps: [poetry] }), deps());
    expect(p.installSteps[0].state).toBe("blocked");
    expect(p.ready).toBe(false);
    expect(p.blockers.join(" ")).toMatch(/poetry install.*blocked.*Approve install scripts/);
  });
  it("missing tools are blockers with a way to get them", async () => {
    const p = await buildSetupPlan(config(), deps({ checkTools: () => [{ tool: "pnpm", installed: false, version: null, hint: "Run `corepack enable`." }] }));
    expect(p.ready).toBe(false);
    expect(p.blockers).toEqual(["pnpm is not installed. Run `corepack enable`."]);
  });
  it("a busy port is reported with who holds it; a port nobody can free is a blocker", async () => {
    const busy = await buildSetupPlan(config(), deps({ allocate: () => allocatePorts([{ serviceId: "vite-dev", desired: 5173 }], { isAvailable: async (n) => n !== 5173, ownerOf: async () => ({ pid: 9, name: "node.exe" }) }) }));
    expect(busy.ports[0]).toMatchObject({ desired: 5173, actual: 5174, changed: true });
    expect(busy.ports[0].reason).toContain("node.exe (PID 9)");
    expect(busy.ready).toBe(true);
    const stuck = await buildSetupPlan(config(), deps({ allocate: () => allocatePorts([{ serviceId: "vite-dev", desired: 5173 }], { isAvailable: async () => false, ownerOf: async () => null, maxScan: 3 }) }));
    expect(stuck.ready).toBe(false);
  });
  it("secrets in a command line never appear in the plan", async () => {
    const step: InstallStep = { id: "pip-install", label: "pip --password hunter2", command: "pip", args: ["install", "--index-url", "https://bob:hunter2@host/simple"] };
    const p = await buildSetupPlan(config({ installSteps: [step] }), deps());
    expect(JSON.stringify(p.installSteps)).not.toContain("hunter2");
    const start = await buildSetupPlan(config({ startCommands: [cmd("x", "node", ["server.js", "--token", "hunter2"])] }), deps());
    expect(JSON.stringify(start.startCommands)).not.toContain("hunter2");
  });
  it("detection reasons, env files and planned env syncs are included", async () => {
    const detection = { tier: "tier1" as const, confidence: 90, reasons: ["react is a dependency (+35)"], warnings: [] };
    const p = await buildSetupPlan(config({ detection }), deps({ envTargets: () => [{ dir: "frontend", exists: true, missingKeys: ["VITE_API_BASE"], hasExample: true }] }));
    expect(p.detection).toEqual(detection);
    expect(p.env.targets[0].missingKeys).toEqual(["VITE_API_BASE"]);
    expect(p.frameworkName).toBe("React + Vite");
  });
});

describe("running processes view", () => {
  const svc = (commandId: string, alive: boolean, pid = 100) => ({ commandId, pid, alive, startedAt: "2024-01-01T00:00:00Z", exitedAt: null, exitCode: null, signal: null, lastError: null });
  const entries = [{ projectId: "a", projectName: "A", projectPath: "/a" }, { projectId: "b", projectName: "B", projectPath: "/b" }, { projectId: "c", projectPath: "/c", projectName: "C" }];
  it("lists only projects with live services, with real ports, uptime and child counts", () => {
    const table = [{ pid: 100, ppid: 1, cpu: 0, rssKB: 0 }, { pid: 101, ppid: 100, cpu: 0, rssKB: 0 }];
    const asg = new Map<string, PortAssignment[]>([["a", [{ serviceId: "web", desired: 5173, actual: 5175, changed: true, failed: false, reason: "", owner: null }]]]);
    const out = buildRunningOverview(entries, (id) => (id === "a" ? [svc("web", true), svc("old", false, 5)] : id === "b" ? [svc("x", false)] : []), asg, table, new Date("2024-01-01T00:01:00Z"));
    expect(out).toEqual([{ projectId: "a", projectName: "A", projectPath: "/a", services: [{ id: "web", label: "web", pid: 100, port: 5175, url: "http://localhost:5175", uptimeSeconds: 60, childCount: 1 }] }]);
  });
  it("nothing running → empty", () => expect(buildRunningOverview(entries, () => [], new Map(), [])).toEqual([]));
});

describe("port manager view", () => {
  const items = [
    { projectId: "a", projectName: "A", commands: [cmd("vite-dev", "npm", [])], ports: [5173] },
    { projectId: "b", projectName: "B", commands: [cmd("vite-dev", "npm", []), cmd("uvicorn-dev", "x", [])], ports: [5173, 8000] },
  ];
  const usage = (rows: Record<number, { pid: number; name: string }>) => async (ports: number[]): Promise<PortUsage[]> => ports.map((port) => ({ port, inUse: port in rows, pid: rows[port]?.pid ?? null, name: rows[port]?.name ?? null }));
  it("shows who holds each port, and which projects want the same configured port", async () => {
    const rows = await buildPortsOverview(items, new Map(), () => false, usage({ 5173: { pid: 7, name: "node.exe" } }));
    const a = rows.find((r) => r.projectId === "a")!;
    expect(a).toMatchObject({ port: 5173, running: false, inUse: true, owner: { pid: 7, name: "node.exe" }, conflictsWith: ["B/vite-dev"] });
    expect(rows.find((r) => r.serviceId === "uvicorn-dev")).toMatchObject({ inUse: false, owner: null, conflictsWith: [] });
  });
  it("a running service shows the port it really got, not the configured one", async () => {
    const asg = new Map<string, PortAssignment[]>([["a", [{ serviceId: "vite-dev", desired: 5173, actual: 5180, changed: true, failed: false, reason: "", owner: null }]]]);
    const rows = await buildPortsOverview(items.slice(0, 1), asg, () => true, usage({ 5180: { pid: 4242, name: "node" } }));
    expect(rows[0]).toMatchObject({ desired: 5173, port: 5180, running: true, inUse: true });
  });
  it("inspects in chunks of 20 ports (the IPC limit) and handles services without a port", async () => {
    const many = [{ projectId: "m", projectName: "M", commands: Array.from({ length: 45 }, (_, i) => cmd(`s${i}`, "x", [])), ports: Array.from({ length: 45 }, (_, i) => 4000 + i) }];
    const sizes: number[] = [];
    const rows = await buildPortsOverview(many, new Map(), () => false, async (p) => { sizes.push(p.length); return usage({})(p); });
    expect(sizes).toEqual([20, 20, 5]);
    expect(rows).toHaveLength(45);
    const none = await buildPortsOverview([{ projectId: "n", projectName: "N", commands: [cmd("worker", "x", [])], ports: [] }], new Map(), () => false, usage({}));
    expect(none[0]).toMatchObject({ desired: null, port: null, inUse: false });
  });
});

describe("about screen", () => {
  it("lists frameworks by tier so tested and experimental support are never mixed up", () => {
    const a = buildAboutInfo({ version: "0.3.0", electron: "31", chrome: "126", node: "20", platform: "win32", arch: "x64", dataDir: "C:\\Users\\me\\.sgstarter" });
    expect(a.version).toBe("0.3.0");
    const t1 = a.frameworks.tier1.map((f) => f.id), t2 = a.frameworks.tier2.map((f) => f.id), t3 = a.frameworks.tier3.map((f) => f.id);
    expect(t1).toEqual(expect.arrayContaining(["react-vite", "nextjs", "vue", "angular", "express", "nestjs", "fastapi", "django", "flask", "streamlit", "spring-boot", "docker-compose"]));
    expect(t2).toEqual(expect.arrayContaining(["sveltekit", "nuxt", "go", "rust", "laravel", "aspnet", "rails", "dockerfile"]));
    expect(t3.sort()).toEqual(["node-script", "python-script"]);
    expect(t1.filter((id) => t2.includes(id) || t3.includes(id))).toEqual([]);
    expect(a.protections.length).toBeGreaterThanOrEqual(8);
  });
});

describe("masking secrets for display", () => {
  it.each(["DB_PASSWORD", "API_KEY", "apikey", "SECRET_KEY", "AUTH_TOKEN", "DATABASE_URL", "AWS_SECRET_ACCESS_KEY", "SESSION_ID", "STRIPE_PRIVATE_KEY"])("%s is a secret key", (k) => expect(isSecretKey(k)).toBe(true));
  it.each(["PORT", "VITE_API_BASE", "NODE_ENV", "DEBUG", "HOST"])("%s is not", (k) => expect(isSecretKey(k)).toBe(false));
  it("masks secret values and URL passwords, keeps everything else byte for byte (including CRLF)", () => {
    const text = "# comment\r\nPORT=3000\r\nexport API_KEY=abc123\r\nDB_PASSWORD='p w'\r\nDATABASE_URL=postgres://u:pw@h/db\r\nMAIL=smtp://bob:hunter2@mail:25\r\nEMPTY_TOKEN=\r\n";
    const out = maskEnvText(text);
    expect(out).not.toMatch(/abc123|p w|pw@|hunter2/);
    expect(out).toContain("PORT=3000\r\n");
    expect(out).toContain("# comment\r\n");
    expect(out).toContain("export API_KEY=••••••••\r\n");
    expect(out).toContain("MAIL=smtp://bob:••••••••@mail:25");
    expect(out).toContain("EMPTY_TOKEN=\r\n");
  });
});
