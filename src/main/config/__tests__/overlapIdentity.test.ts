import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { registerOpenedProject } from "../identity";
import { findOverlap, parentCovering } from "../overlap";
import { readProjectConfig, writeProjectConfig } from "../projectConfig";
import { listRegisteredProjects, upsertRegistryEntry } from "../projectRegistry";
import { validateConfigShape } from "../../security/startGate";
import { makeConfig } from "../../security/__tests__/helpers";
import { isolateHome, restoreHome } from "../../security/__tests__/helpers";

let home: string;
beforeEach(() => { home = isolateHome(); });
afterEach(restoreHome);

const globalFile = () => path.join(home, ".sgstarter", "global-config.json");
const mkdir = (...p: string[]) => { const d = path.join(home, ...p); fs.mkdirSync(d, { recursive: true }); return d; };
/** A project on disk (config saved in the folder) opened the way openProject registers it. */
function open(dir: string, over: Parameters<typeof makeConfig>[1] = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const cfg = makeConfig(dir, over);
  writeProjectConfig(dir, cfg);
  return registerOpenedProject(dir, readProjectConfig(dir)!);
}
const withFrontend = { startCommands: [{ id: "fe", label: "fe", command: "npm", args: ["run", "dev"], cwd: "frontend" }] };

describe("parent/child folders", () => {
  it("a folder a registered project already runs opens that project: no duplicate, identity and registry untouched", () => {
    const { config: parent } = open(path.join(home, "app"), withFrontend);
    const child = mkdir("app", "frontend");
    const before = fs.readFileSync(globalFile(), "utf-8");
    const overlap = findOverlap(child, listRegisteredProjects());
    expect(overlap.inside?.projectId).toBe(parent.projectId);
    const got = parentCovering(overlap.inside, child, readProjectConfig, validateConfigShape);
    expect(got).toMatchObject({ projectId: parent.projectId, projectPath: parent.projectPath });
    expect(fs.readFileSync(globalFile(), "utf-8")).toBe(before);
    expect(listRegisteredProjects()).toHaveLength(1);
  });

  it("the parent's folder comes from the registry, never from a path written inside its config file", () => {
    const { config: parent } = open(path.join(home, "app"), withFrontend);
    const file = path.join(parent.projectPath, ".sgstarter", "config.json");
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf-8")), projectPath: "/etc/evil" }));
    const child = mkdir("app", "frontend");
    const got = parentCovering(findOverlap(child, listRegisteredProjects()).inside, child, readProjectConfig, validateConfigShape);
    expect(got?.projectPath).toBe(parent.projectPath);
  });

  it("a parent that does not actually run that sub-folder does not swallow it", () => {
    open(path.join(home, "app"), withFrontend);
    const docs = mkdir("app", "docs");
    const overlap = findOverlap(docs, listRegisteredProjects());
    expect(overlap.inside).not.toBeNull();
    expect(parentCovering(overlap.inside, docs, readProjectConfig, validateConfigShape)).toBeNull();
  });

  it("an invalid or missing parent config never captures the folder", () => {
    const { config: parent } = open(path.join(home, "app"), withFrontend);
    const child = mkdir("app", "frontend");
    const file = path.join(parent.projectPath, ".sgstarter", "config.json");
    const good = fs.readFileSync(file, "utf-8");
    const bad = JSON.parse(good); bad.startCommands[0].args = "run dev"; fs.writeFileSync(file, JSON.stringify(bad));
    const inside = findOverlap(child, listRegisteredProjects()).inside;
    expect(parentCovering(inside, child, readProjectConfig, validateConfigShape)).toBeNull();
    fs.rmSync(file);
    expect(parentCovering(inside, child, readProjectConfig, validateConfigShape)).toBeNull();
    expect(parentCovering(null, child, readProjectConfig, validateConfigShape)).toBeNull();
  });

  it("registering a parent of an existing project leaves the child's identity and entry exactly as they were", () => {
    const { config: child } = open(path.join(home, "app", "frontend"));
    const childEntry = listRegisteredProjects()[0];
    const parentDir = path.join(home, "app");
    expect(findOverlap(parentDir, listRegisteredProjects()).contains.map((p) => p.projectId)).toEqual([child.projectId]);
    const { config: parent } = open(parentDir, withFrontend);
    const list = listRegisteredProjects();
    expect(list).toHaveLength(2);
    expect(new Set(list.map((p) => p.projectId)).size).toBe(2);
    expect(list.find((p) => p.projectId === child.projectId)).toEqual(childEntry);
    expect(parent.projectId).not.toBe(child.projectId);
  });

  it("openProject checks overlap before it registers anything", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../../index.ts"), "utf-8");
    const from = src.indexOf("function openProject");
    const body = src.slice(from, src.indexOf("\nfunction ", from + 10));
    expect(body.indexOf("findOverlap(")).toBeGreaterThan(-1);
    expect(body.indexOf("parentCovering(")).toBeGreaterThan(body.indexOf("findOverlap("));
    expect(body.indexOf("registerOpenedProject(")).toBeGreaterThan(body.indexOf("parentCovering("));
  });
});

describe("project identity and duplicates", () => {
  it("a copied folder gets a NEW id and the original project's entry and config are not replaced", () => {
    const a = open(path.join(home, "a"), { pinned: true }).config;
    const entryA = listRegisteredProjects()[0];
    const dirB = path.join(home, "b");
    fs.cpSync(a.projectPath, dirB, { recursive: true });
    const { config: b, action } = registerOpenedProject(dirB, readProjectConfig(dirB)!);
    expect(action).toBe("copy");
    expect(b.projectId).not.toBe(a.projectId);
    expect(readProjectConfig(dirB)?.projectId).toBe(b.projectId); // the copy's own file got the new id
    expect(readProjectConfig(a.projectPath)?.projectId).toBe(a.projectId); // the original's file is untouched
    const list = listRegisteredProjects();
    expect(list).toHaveLength(2);
    expect(list.find((p) => p.projectId === a.projectId)).toEqual(entryA);
  });

  it("a moved folder (old location gone) keeps its id and replaces its own entry only", () => {
    const a = open(path.join(home, "old")).config;
    fs.renameSync(a.projectPath, path.join(home, "new"));
    const { config, action } = registerOpenedProject(path.join(home, "new"), readProjectConfig(path.join(home, "new"))!);
    expect(action).toBe("moved");
    expect(config.projectId).toBe(a.projectId);
    expect(listRegisteredProjects().map((p) => [p.projectId, p.projectPath])).toEqual([[a.projectId, path.join(home, "new")]]);
  });

  it("an id that is not a UUID is replaced, and every other field (pin, dates, name) is kept", () => {
    const dir = path.join(home, "legacy");
    fs.mkdirSync(dir, { recursive: true });
    writeProjectConfig(dir, makeConfig(dir, { projectId: "project-1", pinned: true, createdAt: "2026-01-01T00:00:00.000Z", lastRunAt: "2026-02-02T00:00:00.000Z" }));
    const { config, action } = registerOpenedProject(dir, readProjectConfig(dir)!);
    expect(action).toBe("invalid");
    expect(config.projectId).not.toBe("project-1");
    expect(readProjectConfig(dir)).toMatchObject({ projectId: config.projectId, pinned: true, createdAt: "2026-01-01T00:00:00.000Z", lastRunAt: "2026-02-02T00:00:00.000Z" });
  });

  it("the same folder never appears twice, however the path is written or whichever id the file carries", () => {
    const a = open(path.join(home, "same")).config;
    const entry = listRegisteredProjects()[0];
    upsertRegistryEntry({ ...entry, projectPath: entry.projectPath + path.sep });
    upsertRegistryEntry({ ...entry, projectId: "99999999-9999-4999-8999-999999999999" }); // stale id for the same folder
    const list = listRegisteredProjects();
    expect(list).toHaveLength(1);
    expect(list[0].projectId).toBe("99999999-9999-4999-8999-999999999999"); // characterization: the folder is the identity, the latest id is the handle
    expect(a.projectId).not.toBe(list[0].projectId);
  });

  it("opening the same project twice is idempotent", () => {
    const { dir } = (() => { const d = path.join(home, "twice"); open(d); return { dir: d }; })();
    const first = fs.readFileSync(globalFile(), "utf-8");
    const cfgBytes = fs.readFileSync(path.join(dir, ".sgstarter", "config.json"), "utf-8");
    registerOpenedProject(dir, readProjectConfig(dir)!);
    expect(fs.readFileSync(globalFile(), "utf-8")).toBe(first);
    expect(fs.readFileSync(path.join(dir, ".sgstarter", "config.json"), "utf-8")).toBe(cfgBytes);
  });
});
