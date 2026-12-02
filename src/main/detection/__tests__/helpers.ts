import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { buildProjectContext } from "../contextBuilder";
import { runDetection } from "../engine";

/** Creates a throwaway project folder from a {relative path: contents} map. */
export function mkProject(files: Record<string, string | object>, name = "proj"): string {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "sgdet-")), name);
  fs.mkdirSync(dir, { recursive: true });
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, typeof content === "string" ? content : JSON.stringify(content));
  }
  return dir;
}
export const detect = (files: Record<string, string | object>, name?: string) => runDetection(mkProject(files, name));
export const ctxOf = (files: Record<string, string | object>) => buildProjectContext(mkProject(files));
/** Install steps and start commands of a detection result, ready to assert on. */
export function commandsOf(dir: string) {
  const out = runDetection(dir);
  const ctx = buildProjectContext(dir);
  return { out, install: out.result!.getInstallSteps(ctx), start: out.result!.getStartCommands(ctx) };
}
export const pkg = (extra: Record<string, unknown>) => ({ "package.json": { name: "x", ...extra } });
