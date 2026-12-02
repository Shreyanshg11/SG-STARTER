import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { reviewAndApprove } from "../approval";
import { Installer } from "../../setup/installer";
import { canCheckUpdates, runGuardedUpdate } from "../../setup/updateAccess";
import { fakeDialog, isolateHome, nodeProject, restoreHome } from "./helpers";
import { gateProjectStart } from "../startGate";
import { getTrust } from "../trust";
import { readProjectConfig } from "../../config/projectConfig";
import { sanitizeSettingsPatch } from "../../config/settings";

let home: string;
beforeEach(() => { home = isolateHome(); });
afterEach(restoreHome);

/** Installer whose spawn is a recorder: any command that would run is captured instead of executed. */
function recorder() {
  const spawned: { file: string; args: string[]; cwd?: string }[] = [];
  const installer = new Installer({
    spawn: ((file: string, args: string[], o: { cwd?: string }) => {
      spawned.push({ file, args, cwd: o.cwd });
      const c = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter };
      c.stdout = new EventEmitter(); c.stderr = new EventEmitter();
      setImmediate(() => c.emit("exit", 0));
      return c;
    }) as never,
  });
  return { installer, spawned };
}
/** The command exactly as it reaches spawn: POSIX passes args separately, Windows passes one cmd.exe line. */
const line = (s: { file: string; args: string[] }) => [s.file, ...s.args].join(" ");
const args = (c: { projectId: string; projectPath: string }, ecosystem: unknown = "npm") => ({ projectId: c.projectId, projectPath: c.projectPath, ecosystem });
const approve = (c: { projectPath: string }, button: number) => reviewAndApprove(c.projectPath, fakeDialog(button).show);

describe("project:runUpdate cannot run commands unless the project is registered, matched and approved", () => {
  it("refuses a folder that is not registered", async () => {
    const { installer, spawned } = recorder();
    const evil = fs.mkdtempSync(path.join(os.tmpdir(), "evil-"));
    const r = await runGuardedUpdate(installer, { projectId: "00000000-0000-4000-8000-000000000000", projectPath: evil, ecosystem: "npm" });
    expect(r.success).toBe(false);
    expect(spawned).toEqual([]);
  });

  it("refuses a project id that belongs to a different folder", async () => {
    const { installer, spawned } = recorder();
    const a = nodeProject(home, "a"); const b = nodeProject(home, "b");
    await approve(a, 1); await approve(b, 1);
    const r = await runGuardedUpdate(installer, { projectId: b.projectId, projectPath: a.projectPath, ecosystem: "npm" });
    expect(r).toMatchObject({ success: false, error: "Unknown project." });
    expect(spawned).toEqual([]);
  });

  it("refuses an unapproved (registered) project and reports that a review is needed", async () => {
    const { installer, spawned } = recorder();
    const a = nodeProject(home, "a");
    const r = await runGuardedUpdate(installer, args(a));
    expect(r.success).toBe(false);
    expect(r.needsTrust?.commands.length).toBeGreaterThan(0);
    expect(spawned).toEqual([]);
  });

  it("refuses malformed input and unknown ecosystems without running anything", async () => {
    const { installer, spawned } = recorder();
    const a = nodeProject(home, "a"); await approve(a, 1);
    for (const bad of [undefined, null, "x", {}, args(a, "gem"), { ...args(a), ecosystem: undefined }, { ...args(a), projectId: 5 }, { ...args(a), projectPath: "../a" }]) {
      expect((await runGuardedUpdate(installer, bad)).success).toBe(false);
    }
    expect(spawned).toEqual([]);
  });

  it("a project whose commands changed after approval is refused again", async () => {
    const { installer, spawned } = recorder();
    const a = nodeProject(home, "a"); await approve(a, 1);
    const cfgFile = path.join(a.projectPath, ".sgstarter", "config.json");
    const cfg = JSON.parse(fs.readFileSync(cfgFile, "utf-8"));
    cfg.startCommands[0].args = ["run", "evil"];
    fs.writeFileSync(cfgFile, JSON.stringify(cfg));
    expect((await runGuardedUpdate(installer, args(a))).success).toBe(false);
    expect(spawned).toEqual([]);
  });

  it("an approved project updates in the project folder, restricted (--ignore-scripts) without install-script approval", async () => {
    const { installer, spawned } = recorder();
    const a = nodeProject(home, "a"); await approve(a, 1);
    const r = await runGuardedUpdate(installer, args(a));
    expect(r.success).toBe(true);
    expect(spawned).toHaveLength(1);
    expect(line(spawned[0])).toMatch(/^(npm|npm\.cmd) update --ignore-scripts$/);
    expect(path.resolve(spawned[0].cwd!)).toBe(path.resolve(a.projectPath));
  });

  it("pip updates are restricted to binary wheels without install-script approval", async () => {
    const { installer, spawned } = recorder();
    const a = nodeProject(home, "a"); await approve(a, 1);
    expect((await runGuardedUpdate(installer, args(a, "pip"))).success).toBe(true);
    expect(line(spawned[0])).toContain("--only-binary=:all:");
  });

  it("scripts are only allowed when install scripts were approved", async () => {
    const { installer, spawned } = recorder();
    const a = nodeProject(home, "a"); await approve(a, 2);
    await runGuardedUpdate(installer, args(a));
    expect(line(spawned[0])).toMatch(/^(npm|npm\.cmd) update$/);
  });

  it("Installer.runUpdate is restricted by default even when called directly", async () => {
    const { installer, spawned } = recorder();
    await installer.runUpdate("id", home, "npm");
    expect(line(spawned[0])).toContain("--ignore-scripts");
  });

  it("an update does not launder a command change: approval of the changed commands is still required", async () => {
    const { installer } = recorder();
    const a = nodeProject(home, "a"); await approve(a, 1);
    await runGuardedUpdate(installer, args(a));
    const cfgFile = path.join(a.projectPath, ".sgstarter", "config.json");
    const cfg = JSON.parse(fs.readFileSync(cfgFile, "utf-8"));
    cfg.startCommands[0].args = ["run", "evil"];
    fs.writeFileSync(cfgFile, JSON.stringify(cfg));
    expect((await runGuardedUpdate(installer, args(a))).success).toBe(false);
  });
});

describe("a failed update cannot move trusted baselines or acknowledge environments", () => {
  /** Stand-in for the installer: touches the project the way a real update would, then reports the given outcome. */
  const touching = (dir: string, ok: boolean) => ({
    runUpdate: async () => {
      fs.writeFileSync(path.join(dir, "package-lock.json"), JSON.stringify({ lockfileVersion: 3, packages: { "": {}, "node_modules/x": { version: "9.9.9" } } }));
      fs.mkdirSync(path.join(dir, "node_modules"), { recursive: true });
      return ok;
    },
  });
  const gate = (c: { projectPath: string }) => gateProjectStart({ ...readProjectConfig(c.projectPath)!, projectPath: c.projectPath });

  it("success: the lockfile change and the new node_modules are absorbed, the project stays approved", async () => {
    const a = nodeProject(home, "a"); await approve(a, 1);
    expect((await runGuardedUpdate(touching(a.projectPath, true), args(a))).success).toBe(true);
    expect(gate(a).allowed).toBe(true);
  });

  it("failure: neither is absorbed, so the project needs a fresh review before it can start", async () => {
    const a = nodeProject(home, "a"); await approve(a, 1);
    expect(gate(a).allowed).toBe(true);
    expect((await runGuardedUpdate(touching(a.projectPath, false), args(a))).success).toBe(false);
    expect(gate(a).allowed).toBe(false);
  });

  it("failure: stored approval record is byte-for-byte unchanged", async () => {
    const a = nodeProject(home, "a"); await approve(a, 1);
    const file = path.join(home, ".sgstarter", "global-config.json");
    const before = JSON.parse(fs.readFileSync(file, "utf-8")).trusted;
    await runGuardedUpdate(touching(a.projectPath, false), args(a));
    expect(JSON.parse(fs.readFileSync(file, "utf-8")).trusted).toEqual(before);
  });

  it("failure: an environment created by the failed update is not acknowledged (only the dependency baseline path is skipped, not the check)", async () => {
    const a = nodeProject(home, "a"); await approve(a, 1);
    await runGuardedUpdate({ runUpdate: async () => { fs.mkdirSync(path.join(a.projectPath, "node_modules"), { recursive: true }); return false; } }, args(a));
    const t = getTrust({ ...readProjectConfig(a.projectPath)!, projectPath: a.projectPath });
    expect(t.state).toBe("environments");
  });
});

describe("update checks only run programs of approved projects", () => {
  it("unregistered and unapproved folders are not checked; approved ones are", async () => {
    const a = nodeProject(home, "a");
    expect(canCheckUpdates(a.projectPath)).toBeNull();
    expect(canCheckUpdates(fs.mkdtempSync(path.join(os.tmpdir(), "evil-")))).toBeNull();
    expect(canCheckUpdates(42)).toBeNull();
    await approve(a, 1);
    expect(canCheckUpdates(a.projectPath)?.projectId).toBe(a.projectId);
  });
});

describe("settings patches from the renderer", () => {
  it("keep only known boolean settings", () => {
    expect(sanitizeSettingsPatch({ closeToTray: true, autoStartPinned: "yes", evil: true, __proto__: { x: 1 } })).toEqual({ closeToTray: true });
    expect(sanitizeSettingsPatch(null)).toEqual({});
  });
});
