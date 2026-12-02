import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

// Reproduces the Windows failure through the real call chain (ProcessManager.start / Installer.runInstallSteps ->
// prepareSpawn -> spawn) by pretending to be win32 and recording what reaches spawn instead of running anything.
const calls: { file: string; args: string[]; shell: unknown }[] = [];
const fakeChild = () => Object.assign(new EventEmitter(), { pid: 2147483000, stdout: new EventEmitter(), stderr: new EventEmitter(), unref() {}, kill() { return true; } });
vi.mock("node:child_process", async (orig) => ({
  ...(await orig<typeof import("node:child_process")>()),
  spawn: vi.fn((file: string, args: string[], opts: { shell?: unknown }) => { calls.push({ file, args, shell: opts?.shell }); return fakeChild(); }),
}));

import { ProcessManager } from "../processManager";
import { Installer } from "../../setup/installer";

const NODE = "C:\\Program Files\\nodejs\\node.exe"; // what process.execPath looks like on Windows, spaces included
const BODY = 'require("fs").writeFileSync("C:\\\\Users\\\\a b\\\\x.pid", "100%"); setInterval(()=>{},1000)'; // the shape services.test.ts / installerFailure.test.ts use
const real = Object.getOwnPropertyDescriptor(process, "platform")!;
beforeEach(() => { calls.length = 0; Object.defineProperty(process, "platform", { value: "win32" }); });
afterEach(() => Object.defineProperty(process, "platform", real));

describe("Windows: a real node.exe with JavaScript arguments reaches spawn directly", () => {
  it("ProcessManager.start passes the exact args with shell:false (was: 'argument contains an unsupported character')", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sgwin-"));
    new ProcessManager().start("p", dir, [{ id: "web", label: "web", command: NODE, args: ["-e", BODY] }]);
    expect(calls).toEqual([{ file: NODE, args: ["-e", BODY], shell: false }]);
  });

  it("Installer.runInstallSteps does the same for an executable step", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sgwin-"));
    const spawned: typeof calls = [];
    const installer = new Installer({
      spawn: ((file: string, args: string[], o: { shell?: unknown }) => {
        spawned.push({ file, args, shell: o.shell });
        const c = fakeChild(); setImmediate(() => c.emit("exit", 0)); return c;
      }) as never,
    });
    const ok = await installer.runInstallSteps("p", dir, [{ id: "s", label: "s", command: NODE, args: ["-e", BODY] } as never]);
    expect(ok).toBe(true);
    expect(spawned).toEqual([{ file: NODE, args: ["-e", BODY], shell: false }]);
  });

  it("a bare 'node' with the same JavaScript is still refused, and the error names the command", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sgwin-"));
    expect(() => new ProcessManager().start("p", dir, [{ id: "web", label: "web", command: "node", args: ["-e", BODY] }])).toThrow(/unsupported character.*command: "node"/);
    expect(calls).toEqual([]); // nothing was spawned
  });

  it("npm still goes through cmd.exe as one quoted line, restricted flags included", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sgwin-"));
    const installer = new Installer({ spawn: ((file: string, args: string[], o: { shell?: unknown }) => { calls.push({ file, args, shell: o.shell }); const c = fakeChild(); setImmediate(() => c.emit("exit", 0)); return c; }) as never });
    await installer.runUpdate("p", dir, "npm");
    expect(calls).toEqual([{ file: "npm.cmd update --ignore-scripts", args: [], shell: true }]);
  });
});
