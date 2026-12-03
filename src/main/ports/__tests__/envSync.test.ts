import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { EnvSyncItem, PortAssignment, StartCommand } from "../../../shared/types";
import { envForService, parseEnvAssignments, planEnvSync, type EnvSyncPlan } from "../envSync";
import { buildEnvLocalUpdate, applyEnvSync } from "../envSyncApply";
import { allocatePorts } from "../allocator";
import { planLaunch } from "../launchPlan";
import { canSymlink, fakeDialog } from "../../security/__tests__/helpers";

const mk = (files: Record<string, string>) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sgenv-"));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
};
const FRONT: StartCommand = { id: "vite-dev", label: "web", command: "npm", args: ["run", "dev"], cwd: "frontend" };
const BACK: StartCommand = { id: "uvicorn-dev", label: "api", command: "uvicorn", args: ["main:app"], cwd: "backend" };
const asg = (serviceId: string, desired: number, actual: number): PortAssignment => ({ serviceId, desired, actual, changed: desired !== actual, failed: false, reason: "", owner: null });
const cfg = (dir: string, cmds: StartCommand[] = [FRONT, BACK]) => ({ projectPath: dir, startCommands: cmds, ports: [5173, 8000] });
const MOVED = [asg("vite-dev", 5173, 5173), asg("uvicorn-dev", 8000, 8002)];
const plan = (files: Record<string, string>, a = MOVED) => planEnvSync(cfg(mk(files)), a);

describe("env parsing", () => {
  it("handles export, quotes, inline comments, blank lines and comments", () => {
    expect(parseEnvAssignments('# c\n\nexport A=1\nB="two words" # note\nC=\'x\'\nD=plain # trailing\n=bad\n')).toEqual([
      { key: "A", value: "1" }, { key: "B", value: "two words" }, { key: "C", value: "x" }, { key: "D", value: "plain" },
    ]);
  });
});

describe("frontend API URLs follow the backend's real port", () => {
  it("rewrites only the port of a declared localhost URL, keeping scheme, host and path", () => {
    const p = plan({ "frontend/.env": "VITE_API_BASE=http://localhost:8000/api/v1\n" });
    expect(p.items).toEqual([expect.objectContaining({ serviceId: "vite-dev", dir: "frontend", variable: "VITE_API_BASE", declaredValue: "http://localhost:8000/api/v1", value: "http://localhost:8002/api/v1", backendId: "uvicorn-dev", file: ".env" })]);
    expect(plan({ "frontend/.env": 'VITE_API_URL="http://127.0.0.1:8000"' }).items[0].value).toBe("http://127.0.0.1:8002");
    expect(plan({ "frontend/.env": "export VITE_BACKEND_URL=https://localhost:8000" }).items[0].value).toBe("https://localhost:8002");
  });
  it("covers the common conventions: Vite, Create React App, Next.js", () => {
    const p = plan({ "frontend/.env": "VITE_API_BASE=http://localhost:8000\nREACT_APP_API_URL=http://localhost:8000\nNEXT_PUBLIC_API_URL=http://localhost:8000\n" });
    expect(p.items.map((i) => i.variable).sort()).toEqual(["NEXT_PUBLIC_API_URL", "REACT_APP_API_URL", "VITE_API_BASE"]);
  });
  it("does nothing when the backend kept its port, or when the project declares no such variable (nothing is invented)", () => {
    expect(plan({ "frontend/.env": "VITE_API_BASE=http://localhost:8000\n" }, [asg("vite-dev", 5173, 5173), asg("uvicorn-dev", 8000, 8000)]).items).toEqual([]);
    expect(plan({ "frontend/README.md": "x" }).items).toEqual([]);
    expect(plan({ "frontend/.env": "VITE_THEME=dark\n" }).items).toEqual([]);
  });
  it("uses the effective value: later files win, and a value that is already right produces no change", () => {
    expect(plan({ "frontend/.env": "VITE_API_BASE=http://localhost:9999\n", "frontend/.env.local": "VITE_API_BASE=http://localhost:8000\n" }).items[0].value).toBe("http://localhost:8002");
    expect(plan({ "frontend/.env": "VITE_API_BASE=http://localhost:8000\n", "frontend/.env.local": "VITE_API_BASE=http://localhost:8002\n" }).items).toEqual([]);
  });
  it("a declaration only in .env.example still counts (it states what the project expects)", () => {
    const i = plan({ "frontend/.env.example": "VITE_API_BASE=http://localhost:8000\n" }).items[0];
    expect(i.file).toBe(".env.example");
  });
  it("two backends are matched by the port the variable points at", () => {
    const api2: StartCommand = { id: "express-start", label: "b", command: "npm", args: [], cwd: "other" };
    const p = planEnvSync({ projectPath: mk({ "frontend/.env": "VITE_API_BASE=http://localhost:3001\n" }), startCommands: [FRONT, BACK, api2] }, [asg("vite-dev", 5173, 5173), asg("uvicorn-dev", 8000, 8000), asg("express-start", 3001, 3005)]);
    expect(p.items[0]).toMatchObject({ backendId: "express-start", value: "http://localhost:3005" });
  });
});

describe("what can never be injected (safety)", () => {
  it.each([
    ["NODE_OPTIONS", "http://localhost:8000"], ["PATH", "http://localhost:8000"], ["LD_PRELOAD", "http://localhost:8000"],
    ["API_URL", "http://localhost:8000"], ["VITE_THEME", "http://localhost:8000"], ["vite_api_base", "http://localhost:8000"],
  ])("variable %s is ignored", (name, value) => expect(plan({ "frontend/.env": `${name}=${value}\n` }).items).toEqual([]));

  it.each([
    "https://api.example.com", "http://localhost.evil.com:8000", "http://localhost:8000@evil.com", "http://localhost:8000.evil.com/x",
    "http://evil.com/?u=http://localhost:8000", "javascript:alert(1)", "http://localhost:8000/ and more", "http://localhost:99999x",
  ])("value %s is never rewritten", (value) => expect(plan({ "frontend/.env": `VITE_API_BASE=${value}\n` }).items.filter((i) => i.declaredValue === value)).toEqual([]));

  it("envForService repeats the checks, so even a hand-made plan cannot inject anything dangerous", () => {
    const evil: EnvSyncPlan = { warnings: [], items: [
      { serviceId: "vite-dev", dir: ".", variable: "NODE_OPTIONS", declaredValue: "", value: "http://localhost:8002", file: ".env", backendId: "x", reason: "" },
      { serviceId: "vite-dev", dir: ".", variable: "VITE_API_BASE", declaredValue: "", value: "http://evil.com:1", file: ".env", backendId: "x", reason: "" },
      { serviceId: "vite-dev", dir: ".", variable: "VITE_API_BASE", declaredValue: "", value: "http://localhost:8002", file: ".env", backendId: "x", reason: "" },
    ] };
    expect(envForService(evil, "vite-dev")).toEqual({ VITE_API_BASE: "http://localhost:8002" });
    expect(envForService(evil, "other")).toEqual({});
  });
  it.skipIf(!canSymlink())("an env file reached through a symlink is never read", () => {
    const outside = mk({ secret: "VITE_API_BASE=http://localhost:8000\n" });
    const dir = mk({});
    fs.mkdirSync(path.join(dir, "frontend"));
    fs.symlinkSync(path.join(outside, "secret"), path.join(dir, "frontend", ".env"));
    expect(planEnvSync(cfg(dir), MOVED).items).toEqual([]);
  });
});

describe("validation warnings (nothing is changed for these)", () => {
  it("a variable pointing at a port that is not one of the project's services", () => {
    expect(plan({ "frontend/.env": "VITE_API_BASE=http://localhost:9000\n" }).warnings.join(" ")).toMatch(/VITE_API_BASE points to localhost:9000, which is not one of this project's services/);
  });
  it("a backend CORS/origin setting that still allows the frontend's old port", () => {
    const p = plan({ "backend/.env": "CORS_ORIGINS=http://localhost:5173,http://localhost:3000\n" }, [asg("vite-dev", 5173, 5174), asg("uvicorn-dev", 8000, 8000)]);
    expect(p.warnings.join(" ")).toMatch(/CORS_ORIGINS still allows localhost:5173, but vite-dev will run on 5174/);
    expect(p.items).toEqual([]);
  });
  it("no warning when nothing moved, or for unrelated backend variables", () => {
    expect(plan({ "backend/.env": "CORS_ORIGINS=http://localhost:5173\n" }, [asg("vite-dev", 5173, 5173), asg("uvicorn-dev", 8000, 8000)]).warnings).toEqual([]);
    expect(plan({ "backend/.env": "DATABASE_URL=postgres://localhost:5173/db\n" }, [asg("vite-dev", 5173, 5174), asg("uvicorn-dev", 8000, 8000)]).warnings).toEqual([]);
  });
});

describe("the whole launch plan (ports + commands + env)", () => {
  it("backend port 8000 is busy: backend moves to 8001, frontend gets the matching URL, .env files are untouched", async () => {
    const dir = mk({ "frontend/.env": "VITE_API_BASE=http://localhost:8000\n" });
    const before = fs.readFileSync(path.join(dir, "frontend/.env"), "utf-8");
    const p = await planLaunch({ ...cfg(dir) }, [FRONT, BACK], [], { isAvailable: async (n) => n !== 8000, ownerOf: async () => ({ pid: 77, name: "python.exe" }) });
    expect(p.assignments.map((a) => [a.serviceId, a.actual])).toEqual([["vite-dev", 5173], ["uvicorn-dev", 8001]]);
    expect(p.commands.find((c) => c.id === "uvicorn-dev")!.args).toEqual(["main:app", "--port", "8001"]);
    expect(p.commands.find((c) => c.id === "vite-dev")!.env).toEqual({ VITE_API_BASE: "http://localhost:8001" });
    expect(p.messages.join("\n")).toMatch(/port 8000 is in use by python\.exe \(PID 77\); using 8001 instead/);
    expect(p.messages.join("\n")).toMatch(/VITE_API_BASE is set to http:\/\/localhost:8001 for this run.*unchanged/);
    expect(fs.readFileSync(path.join(dir, "frontend/.env"), "utf-8")).toBe(before);
  });
  it("restarting only the frontend keeps the running backend's port reserved and still maps to it", async () => {
    const dir = mk({ "frontend/.env": "VITE_API_BASE=http://localhost:8000\n" });
    const live = [asg("uvicorn-dev", 8000, 8003)];
    const p = await planLaunch(cfg(dir), [FRONT], live, { isAvailable: async () => true, ownerOf: async () => null });
    expect(p.commands).toHaveLength(1);
    expect(p.commands[0].env).toEqual({ VITE_API_BASE: "http://localhost:8003" });
    expect(p.assignments.map((a) => a.actual)).toEqual([5173, 8003]);
  });
  it("nothing moves, nothing is injected, and commands are returned unchanged", async () => {
    const p = await planLaunch(cfg(mk({ "frontend/.env": "VITE_API_BASE=http://localhost:8000\n" })), [FRONT, BACK], [], { isAvailable: async () => true, ownerOf: async () => null });
    expect(p.commands).toEqual([FRONT, BACK]);
    expect(p.messages).toEqual([]);
  });
  it("never assumes 5173 or 8000: two Vite apps both asking for 5173 get different ports", async () => {
    const a: StartCommand = { ...FRONT, id: "vite-dev", cwd: "a" };
    const b: StartCommand = { ...FRONT, id: "svelte-dev", cwd: "b" };
    const p = await planLaunch({ projectPath: mk({}), startCommands: [a, b], ports: [5173, 5173] }, [a, b], [], { isAvailable: async () => true, ownerOf: async () => null });
    expect(new Set(p.assignments.map((x) => x.actual)).size).toBe(2);
  });
  void allocatePorts;
});

describe("persisting a sync to .env.local (explicit, confirmed, minimal)", () => {
  const item = (_dir: string): EnvSyncItem => ({ serviceId: "vite-dev", dir: "frontend", variable: "VITE_API_BASE", declaredValue: "http://localhost:8000", value: "http://localhost:8002", file: ".env", backendId: "uvicorn-dev", reason: "uvicorn-dev will run on port 8002, not 8000" });
  const backups = () => fs.mkdtempSync(path.join(os.tmpdir(), "sgbak-"));

  it("buildEnvLocalUpdate changes only the one line and keeps everything else, including CRLF", () => {
    const text = "# my settings\r\nA=1\r\n\r\nVITE_API_BASE=http://localhost:8000\r\n# VITE_API_BASE=old\r\nB=2\r\n";
    const u = buildEnvLocalUpdate(text, "VITE_API_BASE", "http://localhost:8002");
    expect(u.text).toBe("# my settings\r\nA=1\r\n\r\nVITE_API_BASE=http://localhost:8002\r\n# VITE_API_BASE=old\r\nB=2\r\n");
    expect(u.before).toBe("VITE_API_BASE=http://localhost:8000");
  });
  it("appends when the key is missing (commented-out keys do not count), and creates a new file with a note", () => {
    expect(buildEnvLocalUpdate("A=1\n# VITE_API_BASE=x", "VITE_API_BASE", "u").text).toBe("A=1\n# VITE_API_BASE=x\nVITE_API_BASE=u\n");
    expect(buildEnvLocalUpdate("", "K", "v").text).toBe("K=v\n");
    const created = buildEnvLocalUpdate(null, "K", "v");
    expect(created.text).toMatch(/^# Written by SG Starter after you approved it\nK=v\n$/);
    expect(created.before).toBeNull();
  });
  it("cancel (the default button) writes nothing", async () => {
    const dir = mk({ "frontend/.env.local": "A=1\n" });
    const d = fakeDialog(0);
    expect(await applyEnvSync(dir, item(dir), d.show, backups())).toEqual({ applied: false, reason: "cancelled" });
    expect(fs.readFileSync(path.join(dir, "frontend/.env.local"), "utf-8")).toBe("A=1\n");
    expect(d.calls[0].defaultId).toBe(0);
    expect(d.calls[0].detail).toContain("Before: (not set in this file)");
    expect(d.calls[0].detail).toContain("After:  VITE_API_BASE=http://localhost:8002");
  });
  it("approve: writes just that line, and first backs up the old file OUTSIDE the project", async () => {
    const dir = mk({ "frontend/.env.local": "A=1\nVITE_API_BASE=http://localhost:8000\nB=2\n" });
    const root = backups();
    const r = await applyEnvSync(dir, item(dir), fakeDialog(1).show, root);
    expect(r.applied).toBe(true);
    expect(fs.readFileSync(path.join(dir, "frontend/.env.local"), "utf-8")).toBe("A=1\nVITE_API_BASE=http://localhost:8002\nB=2\n");
    const saved = fs.readdirSync(root).flatMap((d) => fs.readdirSync(path.join(root, d)).map((f) => fs.readFileSync(path.join(root, d, f), "utf-8")));
    expect(saved).toEqual(["A=1\nVITE_API_BASE=http://localhost:8000\nB=2\n"]);
    expect(root.startsWith(dir)).toBe(false);
  });
  it("approve for a missing file creates it", async () => {
    const dir = mk({ "frontend/package.json": "{}" });
    expect((await applyEnvSync(dir, item(dir), fakeDialog(1).show, backups())).applied).toBe(true);
    expect(fs.readFileSync(path.join(dir, "frontend/.env.local"), "utf-8")).toContain("VITE_API_BASE=http://localhost:8002");
  });
  it("refuses if the file changes while the dialog is open", async () => {
    const dir = mk({ "frontend/.env.local": "A=1\n" });
    const d = fakeDialog(() => { fs.writeFileSync(path.join(dir, "frontend/.env.local"), "A=2\n"); return 1; });
    const r = await applyEnvSync(dir, item(dir), d.show, backups());
    expect(r.applied).toBe(false);
    expect(r.reason).toMatch(/changed while the dialog was open/);
    expect(fs.readFileSync(path.join(dir, "frontend/.env.local"), "utf-8")).toBe("A=2\n");
  });
  it("never writes a variable or value it should not: no dialog is even shown", async () => {
    const dir = mk({});
    for (const bad of [{ variable: "NODE_OPTIONS" }, { value: "http://evil.com:80" }, { value: "http://localhost:8002; rm -rf" }]) {
      const d = fakeDialog(1);
      const r = await applyEnvSync(dir, { ...item(dir), ...bad }, d.show, backups());
      expect(r.applied).toBe(false);
      expect(d.calls).toHaveLength(0);
    }
  });
  it("refuses a folder outside the project", async () => {
    const dir = mk({});
    await expect(applyEnvSync(dir, { ...item(dir), dir: "../escape" }, fakeDialog(1).show, backups())).rejects.toThrow(/escapes/);
  });
  it.skipIf(!canSymlink())("refuses to write through a symlinked .env.local", async () => {
    const victim = mk({ target: "KEEP\n" });
    const dir = mk({});
    fs.mkdirSync(path.join(dir, "frontend"));
    fs.symlinkSync(path.join(victim, "target"), path.join(dir, "frontend", ".env.local"));
    await expect(applyEnvSync(dir, item(dir), fakeDialog(1).show, backups())).rejects.toThrow(/symbolic link/);
    expect(fs.readFileSync(path.join(victim, "target"), "utf-8")).toBe("KEEP\n");
  });
});

describe("env sync apply: path forms and the backup folder (Windows CI regressions)", () => {
  const item = (): EnvSyncItem => ({ serviceId: "vite-dev", dir: "frontend", variable: "VITE_API_BASE", declaredValue: "http://localhost:8000", value: "http://localhost:8002", reason: "Backend moved" } as EnvSyncItem);
  const outsideDir = (p: string) => fs.mkdtempSync(path.join(os.tmpdir(), p));
  // A link to the project spells the same folder differently, exactly like Windows 8.3 short names (RUNNER~1) do.
  const alias = (real: string) => { const l = path.join(outsideDir("sgalias-"), "alias"); fs.symlinkSync(real, l, "junction"); return l; };

  it("works when the project is given under another spelling of the same folder (alias/short name): writes inside the real project", async () => {
    const real = mk({ "frontend/.env.local": "A=1\nVITE_API_BASE=http://localhost:8000\n" });
    const r = await applyEnvSync(alias(real), item(), fakeDialog(1).show, outsideDir("sgbak-"));
    expect(r.applied).toBe(true);
    expect(fs.readFileSync(path.join(real, "frontend", ".env.local"), "utf-8")).toBe("A=1\nVITE_API_BASE=http://localhost:8002\n");
  });

  it("the dialog and a cancel behave the same through the alias", async () => {
    const real = mk({ "frontend/.env.local": "A=1\n" });
    const d = fakeDialog(0);
    expect(await applyEnvSync(alias(real), item(), d.show, outsideDir("sgbak-"))).toEqual({ applied: false, reason: "cancelled" });
    expect(d.calls[0].message).toContain(path.join("frontend", ".env.local"));
    expect(d.calls[0].message).not.toContain("..");
  });

  it.skipIf(!canSymlink())("a symlinked .env.local is still rejected as a symlink when the project is reached through an alias", async () => {
    const victim = mk({ target: "KEEP\n" });
    const real = mk({});
    fs.mkdirSync(path.join(real, "frontend"));
    fs.symlinkSync(path.join(victim, "target"), path.join(real, "frontend", ".env.local"));
    await expect(applyEnvSync(alias(real), item(), fakeDialog(1).show, outsideDir("sgbak-"))).rejects.toThrow(/symbolic link/);
    expect(fs.readFileSync(path.join(victim, "target"), "utf-8")).toBe("KEEP\n");
  });

  it("a backup folder inside the project (directly or through an alias) is refused before any dialog, and nothing is written", async () => {
    const real = mk({ "frontend/.env.local": "A=1\n" });
    for (const [proj, bak] of [[real, path.join(real, "bak")], [alias(real), path.join(real, "bak2")], [real, path.join(alias(real), "bak3")]] as const) {
      const d = fakeDialog(1);
      const r = await applyEnvSync(proj, item(), d.show, bak);
      expect(r).toEqual({ applied: false, reason: "Refused: the backup folder must be outside the project." });
      expect(d.calls).toHaveLength(0);
      expect(fs.existsSync(bak)).toBe(false);
    }
    expect(fs.readFileSync(path.join(real, "frontend", ".env.local"), "utf-8")).toBe("A=1\n");
  });

  it("an approved backup outside the project is written there and the project holds no backup copy", async () => {
    const real = mk({ "frontend/.env.local": "A=1\n" });
    const bak = outsideDir("sgbak-");
    expect((await applyEnvSync(real, item(), fakeDialog(1).show, bak)).applied).toBe(true);
    expect(fs.readdirSync(bak)).toHaveLength(1);
    expect(fs.readdirSync(path.join(real, "frontend")).sort()).toEqual([".env.local"]);
  });
});
