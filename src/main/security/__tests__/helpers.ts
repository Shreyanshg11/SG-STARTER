import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ProjectConfig, StartCommand } from "../../../shared/types";
import { writeProjectConfig } from "../../config/projectConfig";
import { upsertRegistryEntry } from "../../config/projectRegistry";
import type { ShowMessageBox } from "../approval";

const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };

/** Points ~/.sgstarter at a throwaway folder so tests never touch the real user's data. */
export function isolateHome(): string {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "sghome-"));
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  return home;
}
export function restoreHome(): void {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

export function makeConfig(dir: string, over: Partial<ProjectConfig> = {}): ProjectConfig {
  return {
    projectId: crypto.randomUUID(), projectPath: dir, projectName: path.basename(dir), frameworkId: "node-script", displayName: "Node.js",
    ports: [3000], pinned: false, lastRunAt: null, createdAt: "", terminalPreference: "integrated",
    installSteps: [{ id: "npm-install", label: "npm install", command: "npm", args: ["install"] }],
    startCommands: [{ id: "s", label: "dev", command: "npm", args: ["run", "dev"] }] as StartCommand[],
    ...over,
  };
}

export function register(c: ProjectConfig): void {
  upsertRegistryEntry({ projectId: c.projectId, projectPath: c.projectPath, projectName: c.projectName, frameworkId: c.frameworkId, displayName: c.displayName, pinned: c.pinned, lastRunAt: null, createdAt: "" });
}

/** A registered node project on disk with its config saved in <project>/.sgstarter, like a cloned repo that ships one. */
export function nodeProject(home: string, name: string, over: Partial<ProjectConfig> = {}, scripts: Record<string, string> = { dev: "vite" }): ProjectConfig {
  const dir = path.join(home, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ scripts, dependencies: {} }));
  const cfg = makeConfig(dir, over);
  writeProjectConfig(dir, cfg);
  register(cfg);
  return cfg;
}

/** Fake of Electron's showMessageBox: records every call and answers with the given button index. */
type Answer = number | { response: number; checkboxChecked?: boolean };
export function fakeDialog(answer: Answer | ((o: Parameters<ShowMessageBox>[0]) => Answer | Promise<Answer>)) {
  const calls: Parameters<ShowMessageBox>[0][] = [];
  const show: ShowMessageBox = async (o) => {
    calls.push(o);
    const a = typeof answer === "function" ? await answer(o) : answer;
    return typeof a === "number" ? { response: a } : a;
  };
  return { show, calls };
}

export function canSymlink(): boolean {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "sglink-"));
  try {
    fs.symlinkSync(d, path.join(d, "l"), "dir");
    return true;
  } catch {
    return false;
  }
}
