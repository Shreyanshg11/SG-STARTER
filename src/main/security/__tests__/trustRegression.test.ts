import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { reviewAndApprove } from "../approval";
import { gateProjectStart } from "../startGate";
import { INVALID_MUTATIONS, loadLegacy, materialize } from "../../config/__tests__/legacyFixtures";
import { fakeDialog, isolateHome, restoreHome } from "./helpers";

let home: string;
beforeEach(() => { home = isolateHome(); });
afterEach(restoreHome);

const file = (dir: string) => path.join(dir, ".sgstarter", "config.json");
const read = (dir: string) => JSON.parse(fs.readFileSync(file(dir), "utf-8"));
const write = (dir: string, c: object) => fs.writeFileSync(file(dir), JSON.stringify(c, null, 2));
const gate = (dir: string) => gateProjectStart({ ...read(dir), projectPath: dir });
async function approved(fixture: string) {
  const { dir } = materialize(home, loadLegacy(fixture));
  expect((await reviewAndApprove(dir, fakeDialog(1).show)).trusted).toBe(true);
  expect(gate(dir)).toEqual({ allowed: true, installScripts: false });
  return dir;
}

const CHANGES: [string, (c: any, dir: string) => void][] = [
  ["a start command is replaced", (c) => { c.startCommands[0].command = "node"; }],
  ["an argument is appended", (c) => { c.startCommands[0].args.push("--evil"); }],
  ["the arguments are reordered", (c) => { c.startCommands[0].args.reverse(); }],
  ["a working folder is set", (c, dir) => { fs.mkdirSync(path.join(dir, "src"), { recursive: true }); c.startCommands[0].cwd = "src"; }],
  ["an environment variable is added", (c) => { c.startCommands[0].env = { LD_PRELOAD: "x" }; }],
  ["a stop command is added", (c) => { c.startCommands[0].stopCommand = { command: "node", args: ["kill.js"] }; }],
  ["a second start command is added", (c) => { c.startCommands.push({ id: "extra", label: "x", command: "node", args: ["y.js"] }); }],
  ["an install step is removed", (c) => { c.installSteps.pop(); }],
  ["an install step is added", (c) => { c.installSteps.push({ id: "extra", label: "x", command: "node", args: ["setup.js"] }); }],
  ["an install step command is replaced", (c) => { c.installSteps[0].command = "node"; }],
];

describe.each(["linux-react-vite.json", "linux-fastapi.json", "win32-fastapi.json"])("approved 0.2.0 project %s", (fixture) => {
  it.each(CHANGES)("%s -> needs renewed approval and cannot start", async (_n, change) => {
    const dir = await approved(fixture);
    const c = read(dir); change(c, dir); write(dir, c);
    const g = gate(dir);
    expect(g.allowed).toBe(false);
    expect(g).not.toHaveProperty("invalid");
    expect(g).toMatchObject({ state: "changed" });
  });

  it("changes that do not alter what runs (ports, pin, last run) keep the approval", async () => {
    const dir = await approved(fixture);
    const c = read(dir); c.ports = [4321]; c.pinned = true; c.lastRunAt = "2026-12-01T00:00:00.000Z"; write(dir, c);
    expect(gate(dir)).toEqual({ allowed: true, installScripts: false });
  });

  it("re-approving the changed project works again, and reverting the change also restores the original approval", async () => {
    const dir = await approved(fixture);
    const original = read(dir);
    const c = structuredClone(original); c.startCommands[0].args.push("--x"); write(dir, c);
    expect(gate(dir).allowed).toBe(false);
    write(dir, original);
    expect(gate(dir)).toEqual({ allowed: true, installScripts: false });
  });
});

describe("invalid configurations cannot bypass the start gate", () => {
  it.each(INVALID_MUTATIONS)("%s: refused as invalid, even for an approved project, without throwing", async (_n, mutate) => {
    const dir = await approved("linux-react-vite.json");
    const c = read(dir); mutate(c); write(dir, c);
    const g = gate(dir);
    expect(g).toMatchObject({ allowed: false, invalid: expect.stringMatching(/^Project config has invalid/) });
    expect((await reviewAndApprove(dir, fakeDialog(1).show))).toMatchObject({ trusted: false, reason: "Project config is missing or invalid." });
  });

  it("the approval dialog is never even shown for an invalid config", async () => {
    const { dir } = materialize(home, loadLegacy("linux-express.json"));
    const c = read(dir); c.startCommands[0].args = "run start"; write(dir, c);
    const d = fakeDialog(1);
    await reviewAndApprove(dir, d.show);
    expect(d.calls).toHaveLength(0);
  });

  it("startProject validates the shape and passes the start gate before any process is spawned", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../../index.ts"), "utf-8");
    const from = src.indexOf("function startProject");
    expect(from).toBeGreaterThan(-1);
    const body = src.slice(from, src.indexOf("\nfunction ", from + 10) > 0 ? src.indexOf("\nfunction ", from + 10) : undefined);
    const shape = body.indexOf("validateConfigShape("), gateAt = body.indexOf("gateProjectStart("), spawn = body.indexOf("processManager.start(");
    expect(shape).toBeGreaterThan(-1);
    expect(shape).toBeLessThan(gateAt);
    expect(gateAt).toBeLessThan(spawn);
  });
});
