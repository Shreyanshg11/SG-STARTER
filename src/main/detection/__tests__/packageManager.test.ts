import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { detectNodePackageManager, pmExec, pmInstallStep, pmRun } from "../packageManager";
import { buildProjectContext } from "../contextBuilder";
import { commandsOf, mkProject, pkg } from "./helpers";

const pm = (files: Record<string, string | object>) => detectNodePackageManager(buildProjectContext(mkProject(files)));
const app = (extra: Record<string, string | object> = {}, pj: Record<string, unknown> = {}) => ({
  ...pkg({ dependencies: { react: "18" }, devDependencies: { vite: "5" }, scripts: { dev: "vite" }, ...pj }), "vite.config.ts": "", ...extra,
});

describe("package manager selection", () => {
  it.each([
    ["pnpm-lock.yaml", "pnpm"], ["yarn.lock", "yarn"], ["bun.lockb", "bun"], ["bun.lock", "bun"], ["package-lock.json", "npm"], ["npm-shrinkwrap.json", "npm"],
  ])("%s → %s (high confidence)", (file, expected) => {
    const d = pm({ ...pkg({}), [file]: "" });
    expect(d).toMatchObject({ pm: expected, confidence: "high" });
    expect(d.reason).toContain(file);
  });

  it("the packageManager field wins, records the version, and warns about a stale lockfile", () => {
    const d = pm({ ...pkg({ packageManager: "pnpm@9.1.0+sha512.abc" }), "package-lock.json": "" });
    expect(d).toMatchObject({ pm: "pnpm", confidence: "high", version: "9.1.0" });
    expect(d.warnings.join(" ")).toMatch(/package-lock\.json.*stale/);
  });

  it("an unsupported packageManager value is ignored with a warning, then lockfiles decide", () => {
    const d = pm({ ...pkg({ packageManager: "deno@1.0.0" }), "yarn.lock": "" });
    expect(d.pm).toBe("yarn");
    expect(d.warnings.join(" ")).toMatch(/not a supported package manager/);
  });

  it("several lockfiles: the newest one is used and the conflict is reported", () => {
    const dir = mkProject({ ...pkg({}), "pnpm-lock.yaml": "", "package-lock.json": "" });
    const old = new Date(Date.now() - 86_400_000);
    fs.utimesSync(path.join(dir, "pnpm-lock.yaml"), old, old);
    const d = detectNodePackageManager(buildProjectContext(dir));
    expect(d).toMatchObject({ pm: "npm", confidence: "medium" });
    expect(d.warnings.join(" ")).toMatch(/Multiple lockfiles.*newest/);

    fs.utimesSync(path.join(dir, "package-lock.json"), old, old);
    const later = new Date();
    fs.utimesSync(path.join(dir, "pnpm-lock.yaml"), later, later);
    expect(detectNodePackageManager(buildProjectContext(dir)).pm).toBe("pnpm");
  });

  it("config files without a lockfile give a medium-confidence choice; conflicting configs fall back to npm with a warning", () => {
    expect(pm({ ...pkg({}), "pnpm-workspace.yaml": "" })).toMatchObject({ pm: "pnpm", confidence: "medium" });
    expect(pm({ ...pkg({}), ".yarnrc.yml": "" })).toMatchObject({ pm: "yarn", confidence: "medium" });
    const both = pm({ ...pkg({}), "pnpm-workspace.yaml": "", "bunfig.toml": "" });
    expect(both).toMatchObject({ pm: "npm", confidence: "low" });
    expect(both.warnings.join(" ")).toMatch(/several package managers/);
  });

  it("with no signal at all it defaults to npm and says why", () => {
    const d = pm(pkg({}));
    expect(d).toMatchObject({ pm: "npm", confidence: "low" });
    expect(d.reason).toMatch(/defaulting to npm/);
  });
});

describe("commands follow the chosen package manager (never a blind npm)", () => {
  it.each([
    ["pnpm-lock.yaml", "pnpm"], ["yarn.lock", "yarn"], ["bun.lockb", "bun"], ["package-lock.json", "npm"],
  ])("%s → one install step and the start command both use %s", (lock, expected) => {
    const { install, start, out } = commandsOf(mkProject(app({ [lock]: "" })));
    expect(install).toEqual([pmInstallStep(expected as never)]);
    expect(install).toHaveLength(1); // never installs a second package manager or runs two installs
    expect(start[0]).toMatchObject({ command: expected, args: ["run", "dev"] });
    expect([...install, ...start].some((c) => c.command === "npm" && expected !== "npm")).toBe(false);
    expect(out.result?.packageManager).toContain(expected);
  });

  it("the CLI fallback (no dev script) is package-manager aware and never lets the manager download anything", () => {
    expect(pmExec("npm", "next", ["dev"])).toMatchObject({ command: "npx", args: ["--no-install", "next", "dev"] });
    expect(pmExec("pnpm", "next", ["dev"])).toMatchObject({ command: "pnpm", args: ["exec", "next", "dev"] });
    expect(pmExec("yarn", "next", ["dev"])).toMatchObject({ command: "yarn", args: ["next", "dev"] });
    expect(pmExec("bun", "next", ["dev"])).toMatchObject({ command: "bun", args: ["x", "next", "dev"] });
    expect(pmRun("pnpm", "start:dev")).toMatchObject({ command: "pnpm", args: ["run", "start:dev"] });
  });

  it("the package manager and its reason are saved with the detection, plus conflict warnings", () => {
    const r = commandsOf(mkProject(app({ "pnpm-lock.yaml": "", "yarn.lock": "" }))).out.result!;
    expect(r.packageManager).toMatch(/^(pnpm|yarn)/);
    expect(r.warnings.join(" ")).toMatch(/Multiple lockfiles/);
    expect(r.reasons.some((x) => x.startsWith("package manager:"))).toBe(true);
  });

  it("a monorepo's service uses its own package manager, not the root's", () => {
    const dir = mkProject({
      "pnpm-lock.yaml": "",
      "frontend/package.json": { dependencies: { react: "18" }, devDependencies: { vite: "5" }, scripts: { dev: "vite" } },
      "frontend/vite.config.ts": "", "frontend/yarn.lock": "",
      "backend/requirements.txt": "fastapi\nuvicorn\n", "backend/main.py": "app = FastAPI()",
    });
    const { start } = commandsOf(dir);
    expect(start.find((c) => c.cwd === "frontend")).toMatchObject({ command: "yarn" });
  });
});
