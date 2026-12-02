import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { getEditorText, saveEditorText } from "../commandsEditor";
import { REPAIR_HINT, configShapeProblem, gateProjectStart } from "../../security/startGate";
import { reviewAndApprove } from "../../security/approval";
import { INVALID_MUTATIONS, loadLegacy, materialize } from "../../config/__tests__/legacyFixtures";
import { fakeDialog, isolateHome, restoreHome } from "../../security/__tests__/helpers";

let home: string;
beforeEach(() => { home = isolateHome(); });
afterEach(restoreHome);

const GOOD = { startText: "npm run dev", installText: "npm install", ports: "5173" };
const cfgFile = (dir: string) => path.join(dir, ".sgstarter", "config.json");
const readRaw = (dir: string) => JSON.parse(fs.readFileSync(cfgFile(dir), "utf-8"));

/** A 0.2.0-written config that the user had pinned, with fields RC3 knows nothing about, then damaged on disk. */
function brokenProject(mutate: (c: Record<string, any>) => void) {
  const fx = loadLegacy("linux-react-vite.json");
  const { dir } = materialize(home, fx);
  const c = readRaw(dir);
  c.pinned = true; c.lastRunAt = "2026-11-01T10:00:00.000Z"; c.futureField = { keep: "me" }; c.detection = { note: "kept" };
  const original = structuredClone(c);
  mutate(c);
  fs.writeFileSync(cfgFile(dir), JSON.stringify(c, null, 2));
  return { dir, original };
}

describe.each(INVALID_MUTATIONS)("invalid legacy config: %s", (_name, mutate) => {
  it("is refused with a clear message that points at the Commands editor, and never throws", () => {
    const { dir } = brokenProject(mutate);
    const cfg = { ...readRaw(dir), projectPath: dir };
    expect(configShapeProblem(cfg)).toMatch(/^Project config has invalid/);
    const gate = gateProjectStart(cfg);
    expect(gate).toMatchObject({ allowed: false });
    expect((gate as { invalid: string }).invalid).toContain(REPAIR_HINT);
  });

  it("the Commands editor still opens (this used to throw), showing what it can", () => {
    const { dir } = brokenProject(mutate);
    const t = getEditorText(dir);
    expect(t).not.toBeNull();
    expect(typeof t!.startText).toBe("string");
    expect(typeof t!.ports).toBe("string");
  });

  it("can be repaired in the editor without losing identity, pin, dates, detection data or unknown fields; then it needs approval", async () => {
    const { dir, original } = brokenProject(mutate);
    const saved = saveEditorText(dir, GOOD);
    expect(saved).not.toHaveProperty("error");
    const onDisk = readRaw(dir);
    expect(configShapeProblem(onDisk)).toBeNull();
    for (const k of ["projectId", "projectName", "frameworkId", "displayName", "pinned", "lastRunAt", "createdAt", "terminalPreference", "futureField", "detection"]) {
      expect(onDisk[k], k).toEqual(original[k]);
    }
    expect(onDisk.startCommands.map((c: any) => [c.command, c.args])).toEqual([["npm", ["run", "dev"]]]);
    expect(onDisk.ports).toEqual([5173]);
    const cfg = { ...onDisk, projectPath: dir };
    expect(gateProjectStart(cfg)).toMatchObject({ allowed: false, state: "review" }); // valid now, but the new commands were never approved
    expect((await reviewAndApprove(dir, fakeDialog(1).show)).trusted).toBe(true);
    expect(gateProjectStart(cfg)).toMatchObject({ allowed: true });
  });
});

describe("saving from the Commands editor", () => {
  it("the result is validated before it is written: 21 commands are refused and the file is left exactly as it was", () => {
    const { dir } = brokenProject((c) => { c.ports = ["x"]; });
    const before = fs.readFileSync(cfgFile(dir), "utf-8");
    const res = saveEditorText(dir, { ...GOOD, startText: Array.from({ length: 21 }, (_, i) => `node ${i}.js`).join("\n") });
    expect(res).toMatchObject({ error: expect.stringMatching(/invalid start commands/) });
    expect(fs.readFileSync(cfgFile(dir), "utf-8")).toBe(before);
    expect(saveEditorText(dir, GOOD)).not.toHaveProperty("error");
  });

  it.each([
    ["no start command", { ...GOOD, startText: "  \n " }, /at least one start command/],
    ["a bad port", { ...GOOD, ports: "99999" }, /Ports must be/],
    ["a non-numeric port", { ...GOOD, ports: "abc" }, /Ports must be/],
    ["non-string input from the renderer", { startText: 5, installText: null, ports: undefined } as never, /Invalid request/],
  ])("refuses %s and writes nothing", (_n, args, msg) => {
    const { dir } = brokenProject((c) => { c.ports = ["x"]; });
    const before = fs.readFileSync(cfgFile(dir), "utf-8");
    expect(saveEditorText(dir, args)).toMatchObject({ error: expect.stringMatching(msg) });
    expect(fs.readFileSync(cfgFile(dir), "utf-8")).toBe(before);
  });

  it("a folder without a config gives an error, not an exception", () => {
    const dir = path.join(home, "empty"); fs.mkdirSync(dir);
    expect(getEditorText(dir)).toBeNull();
    expect(saveEditorText(dir, GOOD)).toEqual({ error: "Project config not found." });
  });

  it("valid commands keep their env and stop command when the user edits only the ports", () => {
    const { dir } = materialize(home, loadLegacy("linux-express.json"));
    const c = readRaw(dir);
    c.startCommands[0].env = { NODE_ENV: "development" }; c.startCommands[0].stopCommand = { command: "node", args: ["stop.js"] };
    fs.writeFileSync(cfgFile(dir), JSON.stringify(c, null, 2));
    const t = getEditorText(dir)!;
    saveEditorText(dir, { startText: t.startText, installText: t.installText, ports: "3001" });
    const after = readRaw(dir);
    expect(after.startCommands).toEqual(c.startCommands);
    expect(after.installSteps).toEqual(c.installSteps);
    expect(after.ports).toEqual([3001]);
  });

  it("editing one command changes only that command; the id of an unchanged line is kept", () => {
    const { dir } = materialize(home, loadLegacy("linux-react-vite.json"));
    const before = readRaw(dir);
    const t = getEditorText(dir)!;
    saveEditorText(dir, { ...t, startText: `${t.startText}\nnode extra.js` });
    const after = readRaw(dir);
    expect(after.startCommands[0]).toEqual(before.startCommands[0]);
    expect(after.startCommands).toHaveLength(2);
  });

  it("the IPC handlers go through the editor module after the registered-folder check", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../../ipcExtras.ts"), "utf-8");
    expect(src).toContain("getEditorText(assertRegisteredProject(projectPath))");
    expect(src).toContain("saveEditorText(assertRegisteredProject(a.projectPath), a)");
  });
});
