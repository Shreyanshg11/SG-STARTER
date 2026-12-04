import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { assertRegisteredProject, resolveInsideProject } from "../pathGuard";
import { gateProjectStart } from "../startGate";
import { findEnvironments } from "../environments";
import { readProjectConfig } from "../../config/projectConfig";
import { scanServices } from "../../detection/subfolderDetection";
import { isolateHome, nodeProject, restoreHome } from "./helpers";

// Junctions need no privilege on Windows (unlike directory symlinks, which the symlink tests skip without Developer Mode),
// so these run on every Windows machine. On Linux/macOS "junction" simply creates a normal symlink: same assertions.
let home: string;
beforeEach(() => { home = isolateHome(); });
afterEach(restoreHome);
const outside = () => fs.mkdtempSync(path.join(os.tmpdir(), "sgjout-"));
const junction = (target: string, at: string) => fs.symlinkSync(target, at, "junction");
const cfgOf = (c: { projectPath: string }) => ({ ...readProjectConfig(c.projectPath)!, projectPath: c.projectPath });

describe("directory junctions (Windows) / links never let a path escape the project", () => {
  it("premise: the canonical-path function resolves a junction to its target", () => {
    const target = outside(); const at = path.join(home, "j");
    junction(target, at);
    expect(fs.realpathSync.native(at)).toBe(fs.realpathSync.native(target));
  });

  it("a junction to the registered folder is accepted; one to elsewhere, or inside the project, is rejected", () => {
    const c = nodeProject(home, "real");
    const alias = path.join(home, "alias"); junction(c.projectPath, alias);
    expect(assertRegisteredProject(alias)).toBe(c.projectPath);
    const evil = path.join(home, "evil"); junction(outside(), evil);
    expect(() => assertRegisteredProject(evil)).toThrow();
    const inner = path.join(c.projectPath, "escape"); junction(outside(), inner);
    expect(() => assertRegisteredProject(inner)).toThrow();
  });

  it("paths beneath a junction that points outside are rejected", () => {
    const c = nodeProject(home, "p2");
    junction(outside(), path.join(c.projectPath, "out"));
    expect(() => resolveInsideProject(c.projectPath, "out")).toThrow();
    expect(() => resolveInsideProject(c.projectPath, "out/deeper/file")).toThrow();
  });

  it("a command working folder that is a junction elsewhere is refused by the start gate", () => {
    const c = nodeProject(home, "cwdj");
    junction(outside(), path.join(c.projectPath, "sub"));
    expect(gateProjectStart({ ...c, startCommands: [{ ...c.startCommands[0], cwd: "sub" }] })).toHaveProperty("invalid");
  });

  it("a node_modules junction is flagged as a linked environment", () => {
    const c = nodeProject(home, "envj");
    junction(outside(), path.join(c.projectPath, "node_modules"));
    expect(findEnvironments(cfgOf(c))).toEqual([{ path: "node_modules", symlink: true }]);
  });

  it("a junctioned sub-folder is never scanned for services", () => {
    const elsewhere = outside();
    fs.writeFileSync(path.join(elsewhere, "package.json"), JSON.stringify({ dependencies: { react: "18" }, devDependencies: { vite: "5" }, scripts: { dev: "vite" } }));
    fs.writeFileSync(path.join(elsewhere, "vite.config.ts"), "");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sgj-proj-"));
    junction(elsewhere, path.join(dir, "frontend"));
    expect(scanServices(dir)).toEqual([]);
  });
});
