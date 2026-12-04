import { beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const rename = vi.hoisted(() => ({ impl: null as null | ((a: string, b: string) => void) }));
vi.mock("node:fs", async (orig) => {
  const actual = await orig<typeof import("node:fs")>();
  return { ...actual, renameSync: (a: string, b: string) => (rename.impl ? rename.impl(a, b) : actual.renameSync(a, b)) };
});

import { writeJsonFile } from "../jsonFile";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "sg-atomic-"));
const err = (code: string) => Object.assign(new Error(code), { code });
beforeEach(() => { rename.impl = null; });

describe("writeJsonFile on Windows-style transient rename failures", () => {
  it.each(["EPERM", "EBUSY", "EACCES"])("retries %s and still writes the file (no temp file left)", (code) => {
    const d = tmp(), f = path.join(d, "c.json");
    fs.writeFileSync(f, '{"old":true}');
    let calls = 0;
    rename.impl = (a, b) => { if (++calls <= 2) throw err(code); fs.copyFileSync(a, b); fs.rmSync(a); };
    writeJsonFile(f, { new: true });
    expect(calls).toBe(3);
    expect(JSON.parse(fs.readFileSync(f, "utf-8"))).toEqual({ new: true });
    expect(fs.readdirSync(d)).toEqual(["c.json"]);
  });

  it("a persistent failure gives up after 6 attempts, throws, leaves the ORIGINAL file intact and removes the temp file", () => {
    const d = tmp(), f = path.join(d, "c.json");
    fs.writeFileSync(f, '{"old":true}');
    let calls = 0;
    rename.impl = () => { calls++; throw err("EPERM"); };
    expect(() => writeJsonFile(f, { new: true })).toThrow(/EPERM/);
    expect(calls).toBe(6);
    expect(JSON.parse(fs.readFileSync(f, "utf-8"))).toEqual({ old: true });
    expect(fs.readdirSync(d)).toEqual(["c.json"]);
  });

  it("an error that is not transient is thrown at once, without retrying", () => {
    const d = tmp(), f = path.join(d, "c.json");
    let calls = 0;
    rename.impl = () => { calls++; throw err("ENOSPC"); };
    expect(() => writeJsonFile(f, { a: 1 })).toThrow(/ENOSPC/);
    expect(calls).toBe(1);
    expect(fs.readdirSync(d)).toEqual([]);
  });

  it("the normal case is unchanged: one rename, valid JSON", () => {
    const d = tmp(), f = path.join(d, "c.json");
    let calls = 0;
    rename.impl = (a, b) => { calls++; fs.copyFileSync(a, b); fs.rmSync(a); };
    writeJsonFile(f, { a: [1, 2] });
    expect(calls).toBe(1);
    expect(JSON.parse(fs.readFileSync(f, "utf-8"))).toEqual({ a: [1, 2] });
  });
});
