import * as fs from "node:fs";
import * as path from "node:path";
import type { ProjectConfig } from "../../../shared/types";

const DIR = path.join(__dirname, "fixtures", "legacy-0.2.0");

/** What the ORIGINAL 0.2.0 code wrote (see fixtures/legacy-0.2.0/README.md for provenance). */
export interface LegacyFixture { platform: "linux" | "win32"; scenario: string; files: Record<string, string>; config: ProjectConfig }

export const legacyFixtureNames = (): string[] => fs.readdirSync(DIR).filter((f) => /^(linux|win32)-.*\.json$/.test(f)).sort();
export const loadLegacy = (file: string): LegacyFixture => JSON.parse(fs.readFileSync(path.join(DIR, file), "utf-8")) as LegacyFixture;
export const legacyGlobalConfigFile = (): string => path.join(DIR, "global-config.json");

/** Recreates the project folder and its <project>/.sgstarter/config.json exactly as 0.2.0 laid them out. */
export function materialize(home: string, fx: LegacyFixture, tag = ""): { dir: string; raw: ProjectConfig } {
  const dir = path.join(home, `${fx.platform}-${fx.scenario}${tag}`);
  for (const [f, content] of Object.entries(fx.files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), content);
  }
  const raw = { ...fx.config, projectPath: dir };
  fs.mkdirSync(path.join(dir, ".sgstarter"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".sgstarter", "config.json"), JSON.stringify(raw, null, 2));
  return { dir, raw };
}

/** Ways a config.json can be wrong (older versions, hand edits). Each must fail RC3's shape check. */
export const INVALID_MUTATIONS: [string, (c: Record<string, any>) => void][] = [
  ["args is a string, not an array", (c) => { c.startCommands[0].args = "run dev"; }],
  ["ports missing", (c) => { delete c.ports; }],
  ["ports hold a string", (c) => { c.ports = ["5173"]; }],
  ["startCommands missing", (c) => { delete c.startCommands; }],
  ["startCommands empty", (c) => { c.startCommands = []; }],
  ["a start command has no id", (c) => { delete c.startCommands[0].id; }],
  ["a start command has an empty command", (c) => { c.startCommands[0].command = ""; }],
  ["installSteps is null", (c) => { c.installSteps = null; }],
  ["cwd is a number", (c) => { c.startCommands[0].cwd = 5; }],
  ["more than 20 start commands", (c) => { c.startCommands = Array.from({ length: 21 }, (_, i) => ({ id: `s${i}`, label: `s${i}`, command: "node", args: [`${i}.js`] })); }],
];
