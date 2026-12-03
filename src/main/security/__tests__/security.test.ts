import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { assertRegisteredProject, normalizeProjectKey, resolveInsideProject } from "../pathGuard";
import { gateProjectStart, validateConfigShape } from "../startGate";
import { readEnv, writeEnv } from "../../extras/envFile";
import { appendLog } from "../../logs/logService";
import { readProjectConfig, writeProjectConfig } from "../../config/projectConfig";
import { killPid, rememberPortOwner } from "../../extras/portInspector";
import { canSymlink, isolateHome, makeConfig, nodeProject, restoreHome } from "./helpers";

let home: string;
beforeEach(() => { home = isolateHome(); });
afterEach(restoreHome);
const link = canSymlink();
const outside = () => fs.mkdtempSync(path.join(os.tmpdir(), "sgoutside-"));

describe("assertRegisteredProject", () => {
  it("accepts registered folders and rejects everything else", () => {
    const c = nodeProject(home, "app");
    expect(assertRegisteredProject(c.projectPath)).toBe(c.projectPath);
    expect(() => assertRegisteredProject(path.join(c.projectPath, ".."))).toThrow();
    expect(() => assertRegisteredProject(path.join(c.projectPath, "sub"))).toThrow(); // sub-folders are not projects
    expect(() => assertRegisteredProject(path.join(c.projectPath, "..", "app", "..", ".."))).toThrow();
    expect(() => assertRegisteredProject("/etc")).toThrow();
    for (const bad of [123, "", "a\0b", null, undefined, {}]) expect(() => assertRegisteredProject(bad)).toThrow();
  });
  it("is case-insensitive on Windows keys only", () => {
    expect(normalizeProjectKey("C:\\Dev\\App", "win32")).toBe(normalizeProjectKey("c:\\dev\\app", "win32"));
    expect(normalizeProjectKey("/Dev/App", "linux")).not.toBe(normalizeProjectKey("/dev/app", "linux"));
  });
  it.skipIf(!link)("accepts a symlink that resolves to the registered folder, rejects one that resolves elsewhere", () => {
    const c = nodeProject(home, "real");
    const alias = path.join(home, "alias");
    fs.symlinkSync(c.projectPath, alias, "dir");
    expect(assertRegisteredProject(alias)).toBe(c.projectPath);
    const evil = path.join(home, "evil");
    fs.symlinkSync(outside(), evil, "dir");
    expect(() => assertRegisteredProject(evil)).toThrow();
    const inner = path.join(c.projectPath, "escape");
    fs.symlinkSync(outside(), inner, "dir");
    expect(() => assertRegisteredProject(inner)).toThrow();
  });
});

describe("resolveInsideProject", () => {
  it("allows nested paths (even ones that do not exist yet) and rejects traversal", () => {
    const c = nodeProject(home, "p");
    expect(resolveInsideProject(c.projectPath, "a/b/new")).toBe(path.join(fs.realpathSync.native(c.projectPath), "a", "b", "new"));
    for (const bad of ["..", "../x", "a/../../x", path.resolve(os.tmpdir())]) expect(() => resolveInsideProject(c.projectPath, bad)).toThrow(/escapes/);
  });
  it.skipIf(!link)("rejects a symlinked folder that points outside, including paths beneath it", () => {
    const c = nodeProject(home, "p2");
    fs.symlinkSync(outside(), path.join(c.projectPath, "out"), "dir");
    expect(() => resolveInsideProject(c.projectPath, "out")).toThrow();
    expect(() => resolveInsideProject(c.projectPath, "out/deeper/file")).toThrow();
  });
});

describe("start gate: untrusted config content", () => {
  it("refuses commands whose working folder is outside the project", () => {
    const c = nodeProject(home, "cwd");
    for (const cwd of ["..", "../..", path.resolve(os.tmpdir())]) {
      const g = gateProjectStart({ ...c, startCommands: [{ ...c.startCommands[0], cwd }] });
      expect(g).toMatchObject({ allowed: false, invalid: expect.stringContaining("outside the project") });
    }
  });
  it.skipIf(!link)("refuses a working folder that is a symlink to somewhere else", () => {
    const c = nodeProject(home, "cwdlink");
    fs.symlinkSync(outside(), path.join(c.projectPath, "sub"), "dir");
    expect(gateProjectStart({ ...c, startCommands: [{ ...c.startCommands[0], cwd: "sub" }] })).toHaveProperty("invalid");
  });
  it("rejects malformed config shapes", () => {
    const ok = makeConfig(home);
    expect(validateConfigShape(ok)).toBeNull();
    const cases: unknown[] = [
      null, "x", { ...ok, startCommands: "rm -rf /" }, { ...ok, startCommands: [] },
      { ...ok, startCommands: [{ id: "s", command: "", args: [] }] },
      { ...ok, startCommands: [{ id: "s", command: "npm", args: "run dev" }] },
      { ...ok, startCommands: [{ id: "s", command: "npm", args: [1] }] },
      { ...ok, startCommands: [{ id: "s", command: "npm", args: [], env: { A: 1 } }] },
      { ...ok, startCommands: [{ id: "s", command: "npm", args: [], stopCommand: { command: 5, args: [] } }] },
      { ...ok, installSteps: "x" }, { ...ok, ports: [0] }, { ...ok, ports: ["80"] },
    ];
    for (const bad of cases) expect(validateConfigShape(bad), JSON.stringify(bad)).not.toBeNull();
  });
});

describe.skipIf(!link)("symlinks planted inside a project are never followed", () => {
  it(".env -> secret file: not displayed, not overwritten", () => {
    const c = nodeProject(home, "env");
    const secret = path.join(outside(), "id_rsa");
    fs.writeFileSync(secret, "PRIVATE KEY");
    fs.symlinkSync(secret, path.join(c.projectPath, ".env"));
    expect(() => readEnv(c.projectPath, ".")).toThrow(/symbolic link/);
    expect(() => writeEnv(c.projectPath, ".", "X=1")).toThrow(/symbolic link/);
    expect(fs.readFileSync(secret, "utf-8")).toBe("PRIVATE KEY");
  });
  it("a symlinked sub-folder cannot be used as an env target", () => {
    const c = nodeProject(home, "env2");
    const dir = outside();
    fs.writeFileSync(path.join(dir, ".env"), "A=1");
    fs.symlinkSync(dir, path.join(c.projectPath, "backend"), "dir");
    expect(() => readEnv(c.projectPath, "backend")).toThrow();
    expect(() => writeEnv(c.projectPath, "backend", "B=2")).toThrow();
    expect(fs.readFileSync(path.join(dir, ".env"), "utf-8")).toBe("A=1");
  });
  it(".sgstarter -> elsewhere: config is not read from or written through it", () => {
    const dir = path.join(home, "cfglink");
    fs.mkdirSync(dir);
    const target = outside();
    fs.symlinkSync(target, path.join(dir, ".sgstarter"), "dir");
    expect(() => writeProjectConfig(dir, makeConfig(dir))).toThrow(/symbolic link/);
    expect(fs.readdirSync(target)).toEqual([]);
    fs.writeFileSync(path.join(target, "config.json"), JSON.stringify(makeConfig(dir)));
    expect(readProjectConfig(dir)).toBeNull();
  });
  it("config.json -> important file is never overwritten", () => {
    const dir = path.join(home, "cfgfile");
    fs.mkdirSync(path.join(dir, ".sgstarter"), { recursive: true });
    const victim = path.join(outside(), "bashrc");
    fs.writeFileSync(victim, "export PATH=1");
    fs.symlinkSync(victim, path.join(dir, ".sgstarter", "config.json"));
    expect(() => writeProjectConfig(dir, makeConfig(dir))).toThrow(/symbolic link/);
    expect(fs.readFileSync(victim, "utf-8")).toBe("export PATH=1");
  });
  it("a symlinked logs folder: logs are skipped instead of written outside the project", () => {
    const dir = path.join(home, "loglink");
    fs.mkdirSync(path.join(dir, ".sgstarter"), { recursive: true });
    const target = outside();
    fs.symlinkSync(target, path.join(dir, ".sgstarter", "logs"), "dir");
    appendLog(dir, { projectId: "x", commandId: "web", stream: "stdout", chunk: "hello", timestamp: "t" });
    expect(fs.readdirSync(target)).toEqual([]);
  });
});

describe("killPid guard", () => {
  it("refuses PIDs that were never reported, tiny PIDs, our own PID, and stale entries", async () => {
    expect((await killPid(99999)).ok).toBe(false);
    expect((await killPid(4)).ok).toBe(false);
    expect((await killPid(process.pid)).error).toMatch(/SG Starter itself/);
    rememberPortOwner(88888, 65000, 1000);
    expect((await killPid(88888, 1000 + 6 * 60 * 1000)).error).toMatch(/Refresh/);
  });
  it("refuses when the PID no longer owns the port", async () => {
    rememberPortOwner(77777, 65001);
    expect((await killPid(77777)).error).toMatch(/no longer owns/);
  });
});
