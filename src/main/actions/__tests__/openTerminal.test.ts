import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import * as path from "node:path";

const calls: { file: string; args: string[]; opts: { cwd?: string; shell?: unknown; detached?: boolean } }[] = [];
vi.mock("node:child_process", async (orig) => ({
  ...(await orig<typeof import("node:child_process")>()),
  spawn: vi.fn((file: string, args: string[], opts: never) => {
    calls.push({ file, args, opts });
    return Object.assign(new EventEmitter(), { unref() {} });
  }),
}));

import { openTerminal } from "../quickActions";

const real = Object.getOwnPropertyDescriptor(process, "platform")!;
const as = (p: string) => Object.defineProperty(process, "platform", { value: p });
beforeEach(() => { calls.length = 0; });
afterEach(() => Object.defineProperty(process, "platform", real));

describe("openTerminal", () => {
  const winPaths = ["C:\\Users\\me\\My Project", "C:\\Users\\me\\100%\\app", "C:\\dev\\%USERPROFILE%\\x", "C:\\dev\\a&b (1)"];

  it.each(winPaths)("Windows: cmd.exe /K with the folder as cwd, nothing interpolated (%s)", async (p) => {
    as("win32");
    expect((await openTerminal(p)).opened).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].file).toBe("cmd.exe");
    expect(calls[0].args).toEqual(["/K"]);
    expect(calls[0].opts.cwd).toBe(p);
    expect(calls[0].opts.shell).toBe(false); // direct exec: no extra cmd.exe layer to expand %VAR% or run &
    expect(JSON.stringify(calls[0])).not.toMatch(/cd \/d/);
  });

  it("macOS: unchanged (open -a Terminal <folder>)", async () => {
    as("darwin");
    await openTerminal("/Users/me/app");
    expect(calls[0]).toMatchObject({ file: "open", args: ["-a", "Terminal", "/Users/me/app"] });
  });

  it("Linux: unchanged (first common terminal, folder as cwd)", async () => {
    as("linux");
    await openTerminal("/home/me/app");
    expect(calls[0]).toMatchObject({ file: "x-terminal-emulator", args: [] });
    expect(calls[0].opts.cwd).toBe("/home/me/app");
  });

  it("the source never builds a 'cd /d <path>' command string", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../quickActions.ts"), "utf-8");
    expect(src).not.toMatch(/cd \/d/);
  });
});
