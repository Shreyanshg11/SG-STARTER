import { describe, it, expect } from "vitest";
import AdmZip from "adm-zip";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { extractProjectZip } from "../zipProject";

function tmp(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "sgz-"));
}

describe("extractProjectZip", () => {
  it("extracts and unwraps a single top-level folder, skipping node_modules", () => {
    const dir = tmp();
    const zip = new AdmZip();
    zip.addFile("app/package.json", Buffer.from("{}"));
    zip.addFile("app/src/a.js", Buffer.from("x"));
    zip.addFile("app/node_modules/x/index.js", Buffer.from("x"));
    zip.writeZip(path.join(dir, "app.zip"));
    const root = extractProjectZip(path.join(dir, "app.zip"), path.join(dir, "out"));
    expect(root).toBe(path.join(dir, "out", "app", "app"));
    expect(fs.existsSync(path.join(root, "package.json"))).toBe(true);
    expect(fs.existsSync(path.join(root, "node_modules"))).toBe(false);
  });

  it("blocks zip-slip and keeps local node_modules on re-extract", () => {
    const dir = tmp();
    const zip = new AdmZip();
    zip.addFile("package.json", Buffer.from("{}"));
    zip.addFile("../evil.txt", Buffer.from("x"));
    zip.writeZip(path.join(dir, "p.zip"));
    const out = path.join(dir, "out");
    const root = extractProjectZip(path.join(dir, "p.zip"), out);
    expect(fs.existsSync(path.join(dir, "evil.txt"))).toBe(false);
    fs.mkdirSync(path.join(root, "node_modules"));
    const zip2 = new AdmZip();
    zip2.addFile("package.json", Buffer.from('{"v":2}'));
    zip2.writeZip(path.join(dir, "p.zip"));
    const future = new Date(Date.now() + 5000);
    fs.utimesSync(path.join(dir, "p.zip"), future, future);
    extractProjectZip(path.join(dir, "p.zip"), out);
    expect(fs.readFileSync(path.join(root, "package.json"), "utf-8")).toBe('{"v":2}');
    expect(fs.existsSync(path.join(root, "node_modules"))).toBe(true);
  });
});
