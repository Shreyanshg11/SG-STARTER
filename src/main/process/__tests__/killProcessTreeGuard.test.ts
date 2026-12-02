import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";

const exec = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", async (orig) => ({ ...(await orig<typeof import("node:child_process")>()), execFileSync: (...a: unknown[]) => exec(...a) }));

import { isKillablePid, killProcessTree } from "../processTree";

const real = Object.getOwnPropertyDescriptor(process, "platform")!;
const as = (p: NodeJS.Platform) => Object.defineProperty(process, "platform", { value: p });
let kill: { mock: { calls: unknown[][] }; mockRestore(): void };
beforeEach(() => {
  exec.mockReset();
  exec.mockReturnValue("  PID  PPID\n"); // an empty process table
  kill = vi.spyOn(process, "kill").mockImplementation(() => true); // nothing real is ever signalled
});
afterEach(() => { kill.mockRestore(); Object.defineProperty(process, "platform", real); });

const INVALID_EVERYWHERE: unknown[] = [NaN, Infinity, -Infinity, -1, -4242, 0, 1, 1.5, 2 ** 31, 2 ** 40, 2 ** 53, Number.MAX_SAFE_INTEGER + 2, "5", "4321", null, undefined, {}, [], true];

describe("isKillablePid", () => {
  it.each(INVALID_EVERYWHERE)("rejects %s on every platform", (v) => {
    expect(isKillablePid(v, "linux")).toBe(false);
    expect(isKillablePid(v, "darwin")).toBe(false);
    expect(isKillablePid(v, "win32")).toBe(false);
  });

  it("POSIX: 2 is the smallest accepted PID, 2147483647 the largest", () => {
    for (const v of [2, 3, 4, 5, 4321, 2147483647]) expect(isKillablePid(v, "linux")).toBe(true);
    expect(isKillablePid(2147483648, "linux")).toBe(false);
  });

  it("Windows: additionally rejects 2, 3 and 4; 5 is the smallest accepted PID", () => {
    for (const v of [2, 3, 4]) expect(isKillablePid(v, "win32")).toBe(false);
    for (const v of [5, 4321, 2147483647]) expect(isKillablePid(v, "win32")).toBe(true);
    expect(isKillablePid(2147483648, "win32")).toBe(false);
  });
});

describe("killProcessTree on the Windows path", () => {
  beforeEach(() => as("win32"));

  it.each([...INVALID_EVERYWHERE, 2, 3, 4])("%s never reaches taskkill or process.kill", (pid) => {
    killProcessTree(pid as number, "SIGKILL");
    expect(exec).not.toHaveBeenCalled();
    expect(kill).not.toHaveBeenCalled();
  });

  it("a valid PID still reaches taskkill with exactly that PID (the guard is not vacuous)", () => {
    killProcessTree(4321, "SIGKILL");
    expect(exec).toHaveBeenCalledTimes(1);
    expect(exec.mock.calls[0].slice(0, 2)).toEqual(["taskkill", ["/PID", "4321", "/T", "/F"]]);
    expect(kill).not.toHaveBeenCalled();
  });

  it("the smallest allowed PID (5) is passed through", () => {
    killProcessTree(5);
    expect(exec.mock.calls[0][1]).toEqual(["/PID", "5", "/T", "/F"]);
  });
});

describe("killProcessTree on the POSIX path", () => {
  beforeEach(() => as("linux"));

  it.each([...INVALID_EVERYWHERE])("%s never reaches ps or process.kill", (pid) => {
    killProcessTree(pid as number, "SIGKILL");
    expect(exec).not.toHaveBeenCalled();
    expect(kill).not.toHaveBeenCalled();
  });

  it("PID 1 (init) is refused before the process table is even read", () => {
    killProcessTree(1, "SIGKILL");
    expect(exec).not.toHaveBeenCalled();
    expect(kill).not.toHaveBeenCalled();
  });

  it("a valid tree is signalled children first, with the requested signal", () => {
    exec.mockReturnValue("  PID  PPID\n 5000 4321\n 5001 5000\n  999    1\n");
    killProcessTree(4321, "SIGKILL");
    expect(kill.mock.calls).toEqual([[5001, "SIGKILL"], [5000, "SIGKILL"], [4321, "SIGKILL"]]);
  });

  it("malformed process-table rows (PID 1, 0, fractions, huge) under the root are never signalled", () => {
    exec.mockReturnValue("  PID  PPID\n 5000 4321\n    1 4321\n    0 4321\n  2.5 4321\n 99999999999 4321\n");
    killProcessTree(4321, "SIGTERM");
    expect(kill.mock.calls.map((c) => c[0])).toEqual([5000, 4321]);
  });

  it("an unreadable process table still stops the root and nothing else", () => {
    exec.mockImplementation(() => { throw new Error("ps failed"); });
    killProcessTree(4321, "SIGKILL");
    expect(kill.mock.calls).toEqual([[4321, "SIGKILL"]]);
  });
});

describe("source order", () => {
  it("killProcessTree validates before it touches taskkill, ps or process.kill", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../processTree.ts"), "utf-8");
    const body = src.slice(src.indexOf("export function killProcessTree"), src.indexOf("function getDescendantPidsIncludingSelf"));
    const guard = body.indexOf("isKillablePid(rootPid)");
    expect(guard).toBeGreaterThan(-1);
    for (const sink of ["execFileSync(", "process.kill(", "getDescendantPidsIncludingSelf("]) expect(body.indexOf(sink)).toBeGreaterThan(guard);
  });
});
