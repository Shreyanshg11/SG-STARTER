import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { readJsonFile, writeJsonFile } from "../jsonFile";
import { readProjectConfig } from "../projectConfig";
import { listRegisteredProjects, upsertRegistryEntry } from "../projectRegistry";
import { isolateHome, restoreHome } from "../../security/__tests__/helpers";

const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "sg-bom-"));
const backups = (d: string) => fs.readdirSync(d).filter((n) => n.includes(".corrupt-"));

describe("readJsonFile: UTF-8 BOM (Notepad, PowerShell Set-Content)", () => {
  it("reads a BOM-prefixed file without treating it as corrupt", () => {
    const d = tmp(), f = path.join(d, "c.json");
    fs.writeFileSync(f, Buffer.concat([BOM, Buffer.from('{"projects":[{"id":1}]}')]));
    expect(readJsonFile(f, { projects: [] })).toEqual({ projects: [{ id: 1 }] });
    expect(backups(d)).toEqual([]);
  });

  it("reads PowerShell-style output (BOM + CRLF + double spaces)", () => {
    const d = tmp(), f = path.join(d, "c.json");
    fs.writeFileSync(f, Buffer.concat([BOM, Buffer.from('{\r\n    "projects":  [\r\n                  1\r\n              ]\r\n}\r\n')]));
    expect(readJsonFile(f, { projects: [] as number[] })).toEqual({ projects: [1] });
  });

  it("still enforces the shape check on a BOM file (wrong shape is backed up, not trusted)", () => {
    const d = tmp(), f = path.join(d, "c.json");
    fs.writeFileSync(f, Buffer.concat([BOM, Buffer.from("[1,2]")]));
    expect(readJsonFile(f, { projects: [] }, (v) => !!v && Array.isArray((v as { projects?: unknown }).projects))).toEqual({ projects: [] });
    expect(backups(d)).toHaveLength(1);
  });

  it("malformed JSON with a BOM: fallback, and ONE backup holding the exact original bytes (BOM included)", () => {
    const d = tmp(), f = path.join(d, "c.json");
    const bytes = Buffer.concat([BOM, Buffer.from('{"projects":[{"projectId":"keepme"')]);
    fs.writeFileSync(f, bytes);
    for (let i = 0; i < 3; i++) expect(readJsonFile(f, { projects: [] })).toEqual({ projects: [] });
    expect(backups(d)).toHaveLength(1);
    expect(fs.readFileSync(path.join(d, backups(d)[0])).equals(bytes)).toBe(true);
  });

  it("malformed JSON without a BOM behaves exactly as before", () => {
    const d = tmp(), f = path.join(d, "c.json");
    fs.writeFileSync(f, "{ not json");
    expect(readJsonFile(f, "fallback")).toBe("fallback");
    expect(backups(d)).toHaveLength(1);
    expect(fs.readFileSync(f, "utf-8")).toBe("{ not json"); // the original is never modified by a read
  });

  it("an empty file, a BOM-only file and a BOM in the middle are corrupt, not valid", () => {
    for (const bytes of [Buffer.alloc(0), BOM, Buffer.concat([Buffer.from("{"), BOM, Buffer.from("}")])]) {
      const d = tmp(), f = path.join(d, "c.json");
      fs.writeFileSync(f, bytes);
      expect(readJsonFile(f, "fb")).toBe("fb");
    }
  });

  it("a missing file gives the fallback and no backup; a valid file without a BOM is unchanged", () => {
    const d = tmp();
    expect(readJsonFile(path.join(d, "nope.json"), 7)).toBe(7);
    fs.writeFileSync(path.join(d, "ok.json"), '{"a":1}');
    expect(readJsonFile(path.join(d, "ok.json"), {})).toEqual({ a: 1 });
    expect(backups(d)).toEqual([]);
  });

  it("writes stay BOM-free (the next save normalises the file)", () => {
    const d = tmp(), f = path.join(d, "c.json");
    fs.writeFileSync(f, Buffer.concat([BOM, Buffer.from('{"a":1}')]));
    writeJsonFile(f, readJsonFile(f, {}));
    expect(fs.readFileSync(f).subarray(0, 3).equals(BOM)).toBe(false);
    expect(JSON.parse(fs.readFileSync(f, "utf-8"))).toEqual({ a: 1 });
  });
});

describe("BOM through the real config readers", () => {
  let home: string;
  beforeEach(() => { home = isolateHome(); });
  afterEach(restoreHome);
  const entry = { projectId: "11111111-1111-4111-8111-111111111111", projectPath: "/p", projectName: "p", frameworkId: "react-vite", displayName: "React + Vite", pinned: true, lastRunAt: null, createdAt: "t" };

  it("global-config.json with a BOM keeps every project, and a later write loses nothing", () => {
    const f = path.join(home, ".sgstarter", "global-config.json");
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, Buffer.concat([BOM, Buffer.from(JSON.stringify({ projects: [entry], settings: { closeToTray: true }, futureKey: 1 }, null, 4).replace(/\n/g, "\r\n"))]));
    expect(listRegisteredProjects()).toEqual([entry]);
    upsertRegistryEntry({ ...entry, projectId: "22222222-2222-4222-8222-222222222222", projectPath: "/q", projectName: "q" });
    const after = JSON.parse(fs.readFileSync(f, "utf-8"));
    expect(after.projects).toHaveLength(2);
    expect(after.settings).toEqual({ closeToTray: true });
    expect(after.futureKey).toBe(1);
    expect(backups(path.dirname(f))).toEqual([]);
  });

  it("a project config.json with a BOM is read, not regenerated", () => {
    const dir = path.join(home, "proj");
    fs.mkdirSync(path.join(dir, ".sgstarter"), { recursive: true });
    const cfg = { projectId: entry.projectId, projectName: "proj", pinned: true, startCommands: [], installSteps: [], ports: [] };
    fs.writeFileSync(path.join(dir, ".sgstarter", "config.json"), Buffer.concat([BOM, Buffer.from(JSON.stringify(cfg))]));
    expect(readProjectConfig(dir)).toMatchObject({ projectId: entry.projectId, pinned: true });
    expect(backups(path.join(dir, ".sgstarter"))).toEqual([]);
  });
});
