import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { registerOpenedProject } from "../identity";
import { readProjectConfig, writeProjectConfig } from "../projectConfig";
import { listRegisteredProjects, recordRun, removeRegistryEntry, setPinned, upsertRegistryEntry } from "../projectRegistry";
import { getSettings, updateSettings } from "../settings";
import { reviewAndApprove } from "../../security/approval";
import { gateProjectStart, validateConfigShape } from "../../security/startGate";
import { fakeDialog, isolateHome, restoreHome } from "../../security/__tests__/helpers";
import { legacyFixtureNames, legacyGlobalConfigFile, loadLegacy, materialize } from "./legacyFixtures";

let home: string;
beforeEach(() => { home = isolateHome(); });
afterEach(restoreHome);

describe("configs written by the ORIGINAL 0.2.0 code are accepted by RC3", () => {
  const names = legacyFixtureNames();

  it("covers every 0.2.0 detector that can be triggered, on both platforms", () => {
    const scenarios = (p: string) => names.filter((n) => n.startsWith(p + "-")).map((n) => loadLegacy(n).scenario).sort();
    const expected = ["django", "docker-compose", "express", "fastapi", "flask", "nextjs", "node-script", "python-script", "react-vite", "spring-boot", "streamlit"];
    expect(scenarios("linux")).toEqual(expected);
    expect(scenarios("win32")).toEqual(expected);
  });

  it("the Windows fixtures really use Windows-style environment paths", () => {
    const fx = loadLegacy("win32-fastapi.json");
    expect(JSON.stringify(fx.config.startCommands)).toContain(".venv\\\\Scripts\\\\");
  });

  describe.each(names)("%s", (name) => {
    it("passes RC3's shape validation as written (no field RC3 requires is missing)", () => {
      expect(validateConfigShape(loadLegacy(name).config)).toBeNull();
    });

    it("opens: identity is kept, nothing is rewritten, the registry entry carries the 0.2.0 values", () => {
      const fx = loadLegacy(name);
      const { dir, raw } = materialize(home, fx);
      const file = path.join(dir, ".sgstarter", "config.json");
      const before = fs.readFileSync(file, "utf-8");
      const { config, action } = registerOpenedProject(dir, readProjectConfig(dir)!);
      expect(action).toBe("same");
      expect(config.projectId).toBe(fx.config.projectId);
      expect(fs.readFileSync(file, "utf-8")).toBe(before);
      expect(listRegisteredProjects()).toEqual([
        { projectId: raw.projectId, projectPath: dir, projectName: raw.projectName, frameworkId: raw.frameworkId, displayName: raw.displayName, pinned: raw.pinned, lastRunAt: raw.lastRunAt, createdAt: raw.createdAt },
      ]);
    });

    it("cannot start unapproved (review, not invalid); after approval it starts; the commands are untouched", async () => {
      const { dir } = materialize(home, loadLegacy(name));
      const cfg = () => ({ ...readProjectConfig(dir)!, projectPath: dir });
      const first = gateProjectStart(cfg());
      expect(first).toMatchObject({ allowed: false, state: "review" });
      expect(first).not.toHaveProperty("invalid");
      expect((await reviewAndApprove(dir, fakeDialog(1).show)).trusted).toBe(true);
      expect(gateProjectStart(cfg())).toEqual({ allowed: true, installScripts: false });
      expect(cfg().startCommands).toEqual(loadLegacy(name).config.startCommands);
    });
  });
});

describe("a 0.2.0 global registry and settings through RC3 reads and writes", () => {
  const fixture = () => JSON.parse(fs.readFileSync(legacyGlobalConfigFile(), "utf-8"));
  const place = (mutate?: (c: any) => void): { file: string; original: any } => {
    const original = fixture(); const c = structuredClone(original); mutate?.(c);
    const file = path.join(home, ".sgstarter", "global-config.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(c, null, 2));
    return { file, original };
  };

  it("reads all three projects with every field, and all five settings; reading writes nothing", () => {
    const { file, original } = place();
    const before = fs.readFileSync(file, "utf-8");
    expect(listRegisteredProjects()).toEqual(original.projects);
    expect(getSettings()).toEqual(original.settings);
    expect(Object.keys(getSettings()).sort()).toEqual(["autoRestart", "autoStartPinned", "closeToTray", "launchAtLogin", "notifications"]);
    expect(fs.readFileSync(file, "utf-8")).toBe(before);
  });

  it("every RC3 write keeps the other projects, all settings, unknown top-level, settings and per-project fields", () => {
    const { file, original } = place((c) => { c.futureKey = { keep: "me" }; c.settings.legacyOnly = 7; c.projects[2].extra = "kept"; });
    const [a, b, c] = original.projects;
    setPinned(b.projectId, true);
    updateSettings({ closeToTray: false });
    upsertRegistryEntry({ ...a, projectName: "storefront-renamed" });
    recordRun(a.projectId);
    const added = { ...b, projectId: "33333333-3333-4333-8333-333333333333", projectPath: "<NEW>", projectName: "new" };
    upsertRegistryEntry(added);
    removeRegistryEntry(added.projectId);

    const after = JSON.parse(fs.readFileSync(file, "utf-8"));
    expect(after.futureKey).toEqual({ keep: "me" });
    expect(after.settings).toEqual({ ...original.settings, closeToTray: false, legacyOnly: 7 });
    expect(after.projects.map((p: any) => p.projectId).sort()).toEqual(original.projects.map((p: any) => p.projectId).sort());
    const byId = (id: string) => after.projects.find((p: any) => p.projectId === id);
    expect(byId(b.projectId)).toEqual({ ...b, pinned: true });
    expect(byId(c.projectId)).toEqual({ ...c, extra: "kept" }); // untouched entry: unknown field and every value intact
    expect(byId(a.projectId)).toMatchObject({ projectName: "storefront-renamed", pinned: true, createdAt: a.createdAt, projectPath: a.projectPath });
    expect(byId(a.projectId).lastRunAt).not.toBe(a.lastRunAt); // recordRun updated it
  });

  it("pinned state: togglePin keeps registry and config in sync (as 0.2.0 did), and a re-open keeps it", () => {
    place();
    const fx = loadLegacy("linux-react-vite.json");
    const { dir } = materialize(home, fx);
    const { config } = registerOpenedProject(dir, readProjectConfig(dir)!);
    // what the registry:togglePin handler does (index.ts), in both 0.2.0 and RC3
    setPinned(config.projectId, true);
    writeProjectConfig(dir, { ...readProjectConfig(dir)!, pinned: true });
    registerOpenedProject(dir, readProjectConfig(dir)!);
    expect(listRegisteredProjects().find((p) => p.projectId === config.projectId)?.pinned).toBe(true);
  });

  it("characterization (same as 0.2.0 openProject): on re-open the project config's pinned value wins over the registry's", () => {
    place();
    const { dir } = materialize(home, loadLegacy("linux-react-vite.json"));
    const { config } = registerOpenedProject(dir, readProjectConfig(dir)!);
    setPinned(config.projectId, true); // registry only; the config file still says false
    registerOpenedProject(dir, readProjectConfig(dir)!);
    expect(listRegisteredProjects().find((p) => p.projectId === config.projectId)?.pinned).toBe(false);
  });
});
