import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { reviewAndApprove } from "../approval";
import { findEnvironments } from "../environments";
import { gateProjectStart, startablePinned } from "../startGate";
import { getTrust, recordKnownEnvironments, trustProject } from "../trust";
import { readProjectConfig } from "../../config/projectConfig";
import { listRegisteredProjects } from "../../config/projectRegistry";
import { canSymlink, fakeDialog, isolateHome, nodeProject, restoreHome } from "./helpers";

let home: string;
beforeEach(() => { home = isolateHome(); });
afterEach(restoreHome);

const cfgOf = (c: { projectPath: string }) => ({ ...readProjectConfig(c.projectPath)!, projectPath: c.projectPath });
const mk = (dir: string, rel: string) => fs.mkdirSync(path.join(dir, rel), { recursive: true });
const tick = (button: number) => fakeDialog({ response: button, checkboxChecked: true });

describe("findEnvironments", () => {
  it("finds node_modules/.venv/venv at the root and in command working folders only", () => {
    const c = nodeProject(home, "e1", { startCommands: [{ id: "s", label: "r", command: "npm", args: ["run", "dev"], cwd: "frontend" }] });
    mk(c.projectPath, "node_modules");
    mk(c.projectPath, "frontend/node_modules");
    mk(c.projectPath, "backend/.venv"); // not a command folder
    mk(c.projectPath, "venv");
    expect(findEnvironments(cfgOf(c)).map((e) => e.path)).toEqual(["frontend/node_modules", "node_modules", "venv"]);
  });
  it("is empty for a clean project", () => {
    expect(findEnvironments(cfgOf(nodeProject(home, "clean")))).toEqual([]);
  });
  it.skipIf(!canSymlink())("flags a symlinked environment", () => {
    const c = nodeProject(home, "e2");
    fs.symlinkSync(fs.mkdtempSync(path.join(os.tmpdir(), "sgout-")), path.join(c.projectPath, "node_modules"), "dir");
    expect(findEnvironments(cfgOf(c))).toEqual([{ path: "node_modules", symlink: true }]);
  });
});

describe("approving a project that ships its own environments", () => {
  it("shows them, and approval needs the explicit acknowledgement tick-box", async () => {
    const c = nodeProject(home, "ship");
    mk(c.projectPath, "node_modules");
    mk(c.projectPath, ".venv");
    const d = fakeDialog({ response: 1, checkboxChecked: false });
    const r = await reviewAndApprove(c.projectPath, d.show);
    expect(r).toEqual({ trusted: false, reason: "cancelled" }); // pressed Approve 3 times without ticking
    expect(d.calls).toHaveLength(3);
    expect(d.calls[0].checkboxLabel).toMatch(/did not create/);
    expect(d.calls[0].detail).toContain("node_modules");
    expect(d.calls[0].detail).toContain(".venv");
    expect(d.calls[1].detail).toMatch(/Tick the acknowledgement/);
    expect(getTrust(cfgOf(c)).state).toBe("review");
  });

  it("ticking the box approves and records the acknowledged environments", async () => {
    const c = nodeProject(home, "ack");
    mk(c.projectPath, "node_modules");
    expect(await reviewAndApprove(c.projectPath, tick(1).show)).toEqual({ trusted: true });
    const t = getTrust(cfgOf(c));
    expect(t.state).toBe("trusted");
    expect(t.knownEnvs).toEqual(["node_modules"]);
  });

  it("ticking then pressing Cancel approves nothing", async () => {
    const c = nodeProject(home, "cancel");
    mk(c.projectPath, ".venv");
    expect((await reviewAndApprove(c.projectPath, tick(0).show)).trusted).toBe(false);
    expect(getTrust(cfgOf(c)).state).toBe("review");
  });

  it("projects without environments get no tick-box", async () => {
    const c = nodeProject(home, "none");
    const d = fakeDialog(1);
    await reviewAndApprove(c.projectPath, d.show);
    expect(d.calls[0].checkboxLabel).toBeUndefined();
  });

  it("an environment that appears while the dialog is open is not acknowledged", async () => {
    const c = nodeProject(home, "race");
    const d = fakeDialog(() => {
      mk(c.projectPath, "node_modules");
      return { response: 1, checkboxChecked: true };
    });
    await reviewAndApprove(c.projectPath, d.show);
    expect(getTrust(cfgOf(c)).state).toBe("environments");
  });
});

describe("an environment appearing after approval", () => {
  it("blocks start until acknowledged, keeping the install-scripts choice", async () => {
    const c = nodeProject(home, "late");
    await reviewAndApprove(c.projectPath, fakeDialog(2).show); // approved WITH install scripts
    mk(c.projectPath, "node_modules");
    const t = getTrust(cfgOf(c));
    expect(t.state).toBe("environments");
    expect(t.unknownEnvs).toEqual(["node_modules"]);
    const gate = gateProjectStart(cfgOf(c));
    expect(gate).toMatchObject({ allowed: false, state: "environments" });

    const d = tick(1);
    expect(await reviewAndApprove(c.projectPath, d.show)).toEqual({ trusted: true });
    expect(d.calls[0].buttons).toEqual(["Cancel", "Acknowledge and continue"]);
    expect(getTrust(cfgOf(c))).toMatchObject({ state: "trusted", installScripts: true, knownEnvs: ["node_modules"] });
  });

  it("pinned auto-start skips it and never prompts", async () => {
    const c = nodeProject(home, "autostart", { pinned: true });
    await reviewAndApprove(c.projectPath, fakeDialog(1).show);
    expect(startablePinned(listRegisteredProjects()).startable).toHaveLength(1);
    mk(c.projectPath, ".venv");
    const r = startablePinned(listRegisteredProjects());
    expect(r.startable).toHaveLength(0);
    expect(r.needReview).toHaveLength(1);
  });

  it("environments SG Starter creates itself are recorded and do not prompt", async () => {
    const c = nodeProject(home, "ours");
    await reviewAndApprove(c.projectPath, fakeDialog(1).show);
    mk(c.projectPath, "node_modules"); // created by the approved npm install
    recordKnownEnvironments(cfgOf(c), ["node_modules"]);
    expect(getTrust(cfgOf(c)).state).toBe("trusted");
    expect(gateProjectStart(cfgOf(c))).toMatchObject({ allowed: true });
  });

  it("recording never upgrades a project that is unapproved or changed", async () => {
    const never = nodeProject(home, "never");
    mk(never.projectPath, "node_modules");
    recordKnownEnvironments(cfgOf(never), ["node_modules"]);
    expect(getTrust(cfgOf(never)).state).toBe("review");

    const c = nodeProject(home, "changed");
    await reviewAndApprove(c.projectPath, fakeDialog(1).show);
    fs.writeFileSync(path.join(c.projectPath, "package.json"), JSON.stringify({ scripts: { dev: "evil" } }));
    mk(c.projectPath, "node_modules");
    recordKnownEnvironments(cfgOf(c), ["node_modules"]);
    expect(getTrust(cfgOf(c)).state).toBe("changed");
  });

  it("a command change resets acknowledged environments", async () => {
    const c = nodeProject(home, "reset");
    mk(c.projectPath, "node_modules");
    await reviewAndApprove(c.projectPath, tick(1).show);
    const edited = cfgOf(c);
    edited.startCommands[0].args = ["run", "other"];
    trustProject(edited, { installScripts: false, knownEnvs: [] });
    expect(getTrust(edited).state).toBe("environments");
  });
});
