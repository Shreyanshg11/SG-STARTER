import { describe, expect, it } from "vitest";
import AdmZip from "adm-zip";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DEFAULT_ZIP_LIMITS, extractProjectZip, isUnsafeEntryName } from "../zipProject";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "sg-zip-"));
function zipOf(files: Record<string, string | Buffer>): string {
  const z = new AdmZip();
  for (const [name, body] of Object.entries(files)) z.addFile(name, Buffer.from(body));
  const f = path.join(tmp(), "p.zip");
  z.writeZip(f);
  return f;
}
const small = { maxEntries: 3, maxTotalBytes: 1000, maxEntryBytes: 600 };

describe("project zip limits", () => {
  it("a normal zip extracts (defaults are generous)", () => {
    const root = extractProjectZip(zipOf({ "app/package.json": "{}", "app/src/a.js": "x" }), tmp());
    expect(fs.existsSync(path.join(root, "package.json"))).toBe(true);
    expect(DEFAULT_ZIP_LIMITS.maxEntries).toBeGreaterThanOrEqual(10_000);
  });

  it("too many files is refused and nothing is written", () => {
    const dest = tmp();
    const z = zipOf({ "a": "1", "b": "2", "c": "3", "d": "4" });
    expect(() => extractProjectZip(z, dest, small)).toThrow(/more than 3 files/);
    expect(fs.readdirSync(dest)).toEqual([]);
  });

  it("a total or single-file size over the limit is refused before extraction", () => {
    const dest = tmp();
    expect(() => extractProjectZip(zipOf({ "big": "x".repeat(700) }), dest, small)).toThrow(/larger than/);
    expect(() => extractProjectZip(zipOf({ "a": "x".repeat(500), "b": "x".repeat(500), "c": "x".repeat(500) }), dest, small)).toThrow(/unpack to more than/);
    expect(fs.readdirSync(dest)).toEqual([]);
  });

  it("files in skipped folders (node_modules, .venv) do not count toward the limits", () => {
    const files: Record<string, string> = { "app/package.json": "{}" };
    for (let i = 0; i < 20; i++) files[`app/node_modules/m${i}/i.js`] = "x".repeat(400);
    expect(() => extractProjectZip(zipOf(files), tmp(), small)).not.toThrow();
  });

  it("zip-slip entries are still skipped", () => {
    const dest = tmp();
    extractProjectZip(zipOf({ "ok.txt": "1", "../../evil.txt": "x" }), dest);
    expect(fs.existsSync(path.join(dest, "..", "evil.txt"))).toBe(false);
  });
});

describe("Windows-unsafe entry names", () => {
  const w = (n: string) => isUnsafeEntryName(n.split("/"), "win32");
  it("flags alternate data streams, drive letters, reserved characters, device names, trailing dot or space", () => {
    for (const bad of ["a.txt:hidden", "C:evil.txt", "dir/file:stream", "a<b", "x|y", "q?", "CON", "dir/nul.txt", "COM1", "LPT9.log", "trail.", "trail "]) expect(w(bad), bad).toBe(true);
  });
  it("keeps normal names, including ones that merely contain a device name", () => {
    for (const ok of ["src/index.ts", ".env.example", "console.ts", "connect/aux-helper.js", "my project/readme.md", "a.b.c"]) expect(w(ok), ok).toBe(false);
  });
  it("is not applied on other platforms", () => {
    expect(isUnsafeEntryName(["a:b"], "linux")).toBe(false);
  });
});

describe("the Windows name filter is applied during extraction", () => {
  it("on win32, stream/device-named entries are skipped while normal files extract", () => {
    const real = Object.getOwnPropertyDescriptor(process, "platform")!;
    Object.defineProperty(process, "platform", { value: "win32" });
    try {
      const dest = tmp();
      extractProjectZip(zipOf({ "ok.txt": "1", "a.txt:hidden": "x", "NUL": "x", "sub/trail.": "x" }), dest);
      expect(fs.readdirSync(path.join(dest, "p")).sort()).toEqual([".sgstarter-zip.json", "ok.txt"]); // extracts into <destRoot>/<zip name>
    } finally {
      Object.defineProperty(process, "platform", real);
    }
  });
});
