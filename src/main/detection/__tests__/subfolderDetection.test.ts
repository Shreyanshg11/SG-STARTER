import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { runDetection } from "../engine";
import { getPendingInstallSteps } from "../../setup/installer";
import { venvPython } from "../../setup/pythonDeps";

let tmpRoot: string;

function mkProjectDir(name: string): string {
  const dir = path.join(tmpRoot, name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

beforeAll(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sgstarter-subfolder-test-"));
});

afterAll(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("subfolder composite detection", () => {
  it("detects a backend/ + frontend/ layout as a single composite project", () => {
    const dir = mkProjectDir("monorepo-app");

    fs.mkdirSync(path.join(dir, "backend", "app"), { recursive: true });
    fs.writeFileSync(path.join(dir, "backend", "requirements.txt"), "fastapi\nuvicorn\n");

    fs.mkdirSync(path.join(dir, "frontend"));
    fs.writeFileSync(
      path.join(dir, "frontend", "package.json"),
      JSON.stringify({ dependencies: { react: "^18" }, devDependencies: { vite: "^5" }, scripts: { dev: "vite" } })
    );
    fs.writeFileSync(path.join(dir, "frontend", "vite.config.ts"), "export default {}");

    const outcome = runDetection(dir);
    expect(outcome.result?.frameworkId).toBe("react-vite+fastapi");
    expect(outcome.result?.defaultPorts).toEqual([5173, 8000]);

    const ctx = { path: dir, entries: [], packageJson: null, pyprojectToml: null, requirementsTxt: null, pipfile: null, readText: () => null };
    const commands = outcome.result!.getStartCommands(ctx as never);
    expect(commands).toHaveLength(2);
    expect(commands.find((c) => c.command === "npm")?.cwd).toBe("frontend");
    expect(commands.find((c) => c.command.includes("uvicorn"))?.cwd).toBe("backend");
  });

  it("skips an already-created backend venv correctly, per subfolder", () => {
    const dir = mkProjectDir("monorepo-with-venv");

    fs.mkdirSync(path.join(dir, "backend", "app"), { recursive: true });
    fs.writeFileSync(path.join(dir, "backend", "requirements.txt"), "fastapi\nuvicorn\n");
    // A real venv: its interpreter exists (package listing is injected below).
    const py = venvPython(path.join(dir, "backend", ".venv"));
    fs.mkdirSync(path.dirname(py), { recursive: true });
    fs.writeFileSync(py, "");

    fs.mkdirSync(path.join(dir, "frontend"));
    fs.writeFileSync(
      path.join(dir, "frontend", "package.json"),
      JSON.stringify({ dependencies: { react: "^18" }, devDependencies: { vite: "^5" }, scripts: { dev: "vite" } })
    );
    fs.writeFileSync(path.join(dir, "frontend", "vite.config.ts"), "export default {}");

    const outcome = runDetection(dir);
    const ctx = { path: dir, entries: [], packageJson: null, pyprojectToml: null, requirementsTxt: null, pipfile: null, readText: () => null };
    const installSteps = outcome.result!.getInstallSteps(ctx as never);

    const pending = getPendingInstallSteps(dir, installSteps, { listInstalled: () => ({ pip: "24", fastapi: "1", uvicorn: "1" }) });
    // Backend's venv steps should be skipped (venv valid and deps installed); only frontend's npm install remains.
    expect(pending.every((s) => s.cwd !== "backend")).toBe(true);
    expect(pending.some((s) => s.cwd === "frontend")).toBe(true);

    // Same venv, but dependencies were never installed: the backend pip step must come back.
    const partial = getPendingInstallSteps(dir, installSteps, { listInstalled: () => ({ pip: "24" }) });
    expect(partial.some((s) => s.cwd === "backend" && s.id === "pip-install")).toBe(true);
  });

  it("does not misfire for a plain single-folder project with unrelated subfolders", () => {
    const dir = mkProjectDir("plain-app-with-subfolders");
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ dependencies: { react: "^18" }, devDependencies: { vite: "^5" }, scripts: { dev: "vite" } })
    );
    fs.writeFileSync(path.join(dir, "vite.config.ts"), "export default {}");
    fs.mkdirSync(path.join(dir, "src")); // an unrelated subfolder that isn't itself a project

    const outcome = runDetection(dir);
    // Top-level detection should win outright; subfolder fallback never even runs.
    expect(outcome.result?.frameworkId).toBe("react-vite");
  });

  it("returns no result for a folder with multiple ambiguous subfolder matches", () => {
    const dir = mkProjectDir("ambiguous-monorepo");

    for (const name of ["service-a", "service-b"]) {
      fs.mkdirSync(path.join(dir, name, "app"), { recursive: true });
      fs.writeFileSync(path.join(dir, name, "requirements.txt"), "fastapi\nuvicorn\n");
    }

    const outcome = runDetection(dir);
    expect(outcome.result).toBeNull();
  });
});
