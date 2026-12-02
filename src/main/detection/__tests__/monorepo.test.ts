import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { buildProjectContext } from "../contextBuilder";
import { runDetection } from "../engine";
import { scanServices } from "../subfolderDetection";
import { coversFolder, findOverlap } from "../../config/overlap";
import { canSymlink } from "../../security/__tests__/helpers";
import { mkProject } from "./helpers";

const vite = (extra: Record<string, unknown> = { scripts: { dev: "vite" } }) => ({ dependencies: { react: "18" }, devDependencies: { vite: "5" }, ...extra });
const api = { "requirements.txt": "fastapi\nuvicorn\n", "main.py": "app = FastAPI()" };
const files = (prefix: string, f: Record<string, string | object>) => Object.fromEntries(Object.entries(f).map(([k, v]) => [`${prefix}/${k}`, v]));

describe("nested and monorepo layouts", () => {
  it("frontend/ + backend/ (the original layout) still works, with each command in its own folder", () => {
    const dir = mkProject({ ...files("frontend", { "package.json": vite(), "vite.config.ts": "" }), ...files("backend", api) });
    const r = runDetection(dir).result!;
    expect(r.frameworkId).toBe("react-vite+fastapi");
    const ctx = buildProjectContext(dir);
    expect(r.getStartCommands(ctx).map((c) => c.cwd).sort()).toEqual(["backend", "frontend"]);
  });
  it("client/ (React) + server/ (Express): a Node frontend and a Node backend are combined", () => {
    const dir = mkProject({
      ...files("client", { "package.json": vite(), "vite.config.ts": "" }),
      ...files("server", { "package.json": { dependencies: { express: "4" }, scripts: { start: "node index.js" } }, "index.js": "" }),
    });
    const r = runDetection(dir).result!;
    expect(r.frameworkId).toBe("react-vite+express");
    expect(r.getStartCommands(buildProjectContext(dir)).map((c) => c.cwd).sort()).toEqual(["client", "server"]);
  });
  it("apps/web + services/api (nested containers) become one composite with nested working folders", () => {
    const dir = mkProject({ ...files("apps/web", { "package.json": vite(), "vite.config.ts": "" }), ...files("services/api", api) });
    const out = runDetection(dir);
    expect(out.result?.frameworkId).toBe("react-vite+fastapi");
    expect(out.services?.map((s) => s.subfolder).sort()).toEqual(["apps/web", "services/api"]);
    expect(out.result!.getInstallSteps(buildProjectContext(dir)).every((s) => s.cwd === "apps/web" || s.cwd === "services/api")).toBe(true);
  });
  it("install step ids stay unique across services (no duplicate installs)", () => {
    const dir = mkProject({ ...files("frontend", { "package.json": vite(), "vite.config.ts": "" }), ...files("backend", api) });
    const ids = runDetection(dir).result!.getInstallSteps(buildProjectContext(dir)).map((s) => `${s.cwd}:${s.id}`);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it("an application folder wins over applications nested inside it (no duplicate registration of the same code)", () => {
    // "apps" is itself an application here, and also holds apps/web: only the outer one is reported.
    const dir = mkProject({ ...files("apps", { "package.json": vite(), "vite.config.ts": "" }), ...files("apps/web", { "package.json": vite(), "vite.config.ts": "" }), ...files("backend", api) });
    expect(scanServices(dir).map((s) => s.subfolder).sort()).toEqual(["apps", "backend"]);
  });
  it("folders deeper than the scanned levels are not treated as separate applications", () => {
    const dir = mkProject({ ...files("frontend", { "package.json": vite(), "vite.config.ts": "" }), ...files("frontend/client", { "package.json": vite(), "vite.config.ts": "" }), ...files("backend", api) });
    expect(scanServices(dir).map((s) => s.subfolder).sort()).toEqual(["backend", "frontend"]);
  });
  it("shared libraries (react+vite but no dev/start script) are not treated as applications", () => {
    const dir = mkProject({ ...files("packages/ui", { "package.json": vite({}), "vite.config.ts": "" }), ...files("apps/web", { "package.json": vite(), "vite.config.ts": "" }), ...files("services/api", api) });
    expect(scanServices(dir).map((s) => s.subfolder).sort()).toEqual(["apps/web", "services/api"]);
    expect(runDetection(dir).result?.frameworkId).toBe("react-vite+fastapi");
  });
  it("ambiguous layouts are not guessed: two backends give no project, but the candidates are returned", () => {
    const dir = mkProject({ ...files("api-a", api), ...files("api-b", api) });
    const out = runDetection(dir);
    expect(out.result).toBeNull();
    expect(out.services?.map((s) => s.subfolder).sort()).toEqual(["api-a", "api-b"]);
    expect(out.services?.every((s) => s.result.frameworkId === "fastapi")).toBe(true);
  });
  it("two frontends plus one backend is ambiguous too (no guessing which frontend)", () => {
    const dir = mkProject({ ...files("web", { "package.json": vite(), "vite.config.ts": "" }), ...files("admin", { "package.json": vite(), "vite.config.ts": "" }), ...files("api", api) });
    expect(runDetection(dir).result).toBeNull();
  });
  it("ignores node_modules, dot-folders and build output", () => {
    const dir = mkProject({ ...files("node_modules/foo", { "package.json": vite(), "vite.config.ts": "" }), ...files(".git/x", api), ...files("dist/app", api) });
    expect(scanServices(dir)).toEqual([]);
  });
  it.skipIf(!canSymlink())("a symlinked sub-folder is never scanned (it could point anywhere on disk)", () => {
    const outside = mkProject({ "package.json": vite(), "vite.config.ts": "" }, "elsewhere");
    const dir = mkProject({ ...files("backend", api) });
    fs.symlinkSync(outside, path.join(dir, "frontend"), "dir");
    expect(runDetection(dir).result).toBeNull();
    expect(scanServices(dir).map((s) => s.subfolder)).toEqual(["backend"]);
  });
  it("a root application is not mixed with unrelated subfolders", () => {
    const dir = mkProject({ "package.json": vite(), "vite.config.ts": "", ...files("backend", api) });
    // frontend and backend in the same repo root: root detection wins (both detected at the root level)
    expect(runDetection(dir).result?.frameworkId).toBe("react-vite");
  });
});

describe("no duplicate registrations (overlap detection)", () => {
  const entry = (p: string, name = path.basename(p)) => ({ projectId: name, projectPath: p, projectName: name });
  const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "sgov-"));
  it("finds the registered project that already contains a folder, and the ones inside a folder", () => {
    const root = tmp();
    fs.mkdirSync(path.join(root, "repo", "frontend"), { recursive: true });
    const repo = entry(path.join(root, "repo"));
    const front = entry(path.join(root, "repo", "frontend"));
    expect(findOverlap(path.join(root, "repo", "frontend"), [repo])).toEqual({ inside: repo, contains: [] });
    expect(findOverlap(path.join(root, "repo"), [front])).toEqual({ inside: null, contains: [front] });
    expect(findOverlap(path.join(root, "repo"), [repo])).toEqual({ inside: null, contains: [] }); // the same folder is not an overlap
    expect(findOverlap(path.join(root, "other"), [repo, front])).toEqual({ inside: null, contains: [] });
  });
  it("picks the closest enclosing project when several contain the folder", () => {
    const root = tmp();
    fs.mkdirSync(path.join(root, "a", "b", "c"), { recursive: true });
    const a = entry(path.join(root, "a")), b = entry(path.join(root, "a", "b"));
    expect(findOverlap(path.join(root, "a", "b", "c"), [a, b]).inside).toBe(b);
  });
  it("a composite parent covers its service folders; a single-app root does not cover arbitrary sub-folders", () => {
    const root = tmp();
    const base = { projectPath: root, installSteps: [] };
    const composite = { ...base, startCommands: [{ id: "a", label: "a", command: "npm", args: [], cwd: "frontend" }, { id: "b", label: "b", command: "uvicorn", args: [], cwd: "backend" }] };
    expect(coversFolder(composite, path.join(root, "frontend"))).toBe(true);
    expect(coversFolder(composite, path.join(root, "backend"))).toBe(true);
    expect(coversFolder(composite, path.join(root, "docs"))).toBe(false);
    const single = { ...base, startCommands: [{ id: "a", label: "a", command: "npm", args: [] }] };
    expect(coversFolder(single, path.join(root, "server"))).toBe(false);
  });
});
