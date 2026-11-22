import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { registerOpenedProject, resolveProjectIdentity } from "../../config/identity";
import { readProjectConfig } from "../../config/projectConfig";
import { listRegisteredProjects, upsertRegistryEntry } from "../../config/projectRegistry";
import { getTrust, trustProject } from "../trust";
import { isolateHome, nodeProject, restoreHome } from "./helpers";

let home: string;
beforeEach(() => { home = isolateHome(); });
afterEach(restoreHome);

const entry = (id: string, p: string) => ({ projectId: id, projectPath: p, projectName: "n", frameworkId: "x", displayName: "X", pinned: false, lastRunAt: null, createdAt: "" });

describe("resolveProjectIdentity", () => {
  const id = crypto.randomUUID();
  it("keeps a free id, or an id already registered to this same folder", () => {
    expect(resolveProjectIdentity("/p/a", { projectId: id }, []).action).toBe("same");
    expect(resolveProjectIdentity("/p/a", { projectId: id }, [entry(id, "/p/a")]).action).toBe("same");
  });
  it("re-issues the id when it belongs to another folder that still exists (a copy)", () => {
    const r = resolveProjectIdentity("/p/b", { projectId: id }, [entry(id, "/p/a")], () => true, () => "new-id");
    expect(r).toEqual({ projectId: "new-id", action: "copy" });
  });
  it("keeps the id when the registered folder is gone (a move)", () => {
    expect(resolveProjectIdentity("/p/b", { projectId: id }, [entry(id, "/p/a")], () => false)).toEqual({ projectId: id, action: "moved" });
  });
  it("replaces ids that are not UUIDs (untrusted file content)", () => {
    for (const bad of ["../../etc/passwd", "", "123", undefined as unknown as string]) {
      expect(resolveProjectIdentity("/p/a", { projectId: bad }, [], () => true, () => "fresh")).toEqual({ projectId: "fresh", action: "invalid" });
    }
  });
});

describe("opening copied and moved folders", () => {
  it("a copy gets its own id and registry entry; the original is untouched; approval is not shared", () => {
    const a = nodeProject(home, "orig");
    trustProject(a, { installScripts: true });
    const copy = path.join(home, "copy");
    fs.cpSync(a.projectPath, copy, { recursive: true });

    const { config, action } = registerOpenedProject(copy, readProjectConfig(copy)!);
    expect(action).toBe("copy");
    expect(config.projectId).not.toBe(a.projectId);
    expect(readProjectConfig(copy)!.projectId).toBe(config.projectId); // persisted
    expect(readProjectConfig(a.projectPath)!.projectId).toBe(a.projectId); // original untouched
    const reg = listRegisteredProjects();
    expect(reg).toHaveLength(2);
    expect(reg.find((p) => p.projectId === a.projectId)!.projectPath).toBe(a.projectPath);
    expect(reg.find((p) => p.projectId === config.projectId)!.projectPath).toBe(copy);
    expect(getTrust({ ...config, projectPath: copy }).state).toBe("review");
    expect(getTrust(a).state).toBe("trusted");
  });

  it("a move keeps the id and updates the one registry entry; approval does not move with it", () => {
    const a = nodeProject(home, "before");
    trustProject(a, { installScripts: false });
    const moved = path.join(home, "after");
    fs.renameSync(a.projectPath, moved);

    const { config, action } = registerOpenedProject(moved, readProjectConfig(moved)!);
    expect(action).toBe("moved");
    expect(config.projectId).toBe(a.projectId);
    expect(listRegisteredProjects()).toHaveLength(1);
    expect(listRegisteredProjects()[0].projectPath).toBe(moved);
    expect(getTrust({ ...config, projectPath: moved }).state).toBe("review");
  });

  it("re-opening the same folder is a no-op; a stale entry for the same folder under another id is replaced", () => {
    const a = nodeProject(home, "same");
    expect(registerOpenedProject(a.projectPath, readProjectConfig(a.projectPath)!).action).toBe("same");
    upsertRegistryEntry(entry(crypto.randomUUID(), a.projectPath));
    expect(listRegisteredProjects().filter((p) => p.projectPath === a.projectPath)).toHaveLength(1);
  });

  it("an invalid id inside the config file is replaced and saved", () => {
    const a = nodeProject(home, "bad");
    const cfgFile = path.join(a.projectPath, ".sgstarter", "config.json");
    fs.writeFileSync(cfgFile, JSON.stringify({ ...a, projectId: "../../x" }));
    const { config, action } = registerOpenedProject(a.projectPath, readProjectConfig(a.projectPath)!);
    expect(action).toBe("invalid");
    expect(config.projectId).toMatch(/^[0-9a-f-]{36}$/);
    expect(readProjectConfig(a.projectPath)!.projectId).toBe(config.projectId);
  });
});
