import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Installer, getPendingInstallSteps } from "../installer";
import { venvPython } from "../pythonDeps";
import type { LogEvent, ProcessStatus } from "../../../shared/types";

function mkTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "sgstarter-installer-test-"));
}

describe("getPendingInstallSteps", () => {
  it("filters out an npm-install step once node_modules exists", () => {
    const dir = mkTempDir();
    const steps = [{ id: "npm-install", label: "npm install", command: "npm", args: ["install"] }];

    expect(getPendingInstallSteps(dir, steps)).toHaveLength(1);
    fs.mkdirSync(path.join(dir, "node_modules"));
    expect(getPendingInstallSteps(dir, steps)).toHaveLength(0);

    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("filters out a venv step once .venv exists", () => {
    const dir = mkTempDir();
    const steps = [{ id: "create-venv", label: "Create venv", command: "python3", args: ["-m", "venv", ".venv"] }];

    expect(getPendingInstallSteps(dir, steps)).toHaveLength(1);
    // A venv is "present" only once its interpreter exists (an empty .venv folder does not count).
    const py = venvPython(path.join(dir, ".venv"));
    fs.mkdirSync(path.dirname(py), { recursive: true });
    fs.writeFileSync(py, "");
    expect(getPendingInstallSteps(dir, steps)).toHaveLength(0);

    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("pip-install stays pending until the venv interpreter reports the required packages", () => {
    const dir = mkTempDir();
    fs.writeFileSync(path.join(dir, "requirements.txt"), "fastapi\nuvicorn\n");
    const steps = [{ id: "pip-install", label: "pip install", command: ".venv/bin/pip", args: ["install", "-r", "requirements.txt"] }];
    const py = venvPython(path.join(dir, ".venv"));

    // .venv folder exists but has no interpreter: not a venv, still pending.
    fs.mkdirSync(path.join(dir, ".venv"));
    expect(getPendingInstallSteps(dir, steps, { listInstalled: () => ({ fastapi: "1", uvicorn: "1" }) })).toHaveLength(1);

    // Valid interpreter, but only bootstrap packages (or one of two deps): pending.
    fs.mkdirSync(path.dirname(py), { recursive: true });
    fs.writeFileSync(py, "");
    expect(getPendingInstallSteps(dir, steps, { listInstalled: () => ({ pip: "24", setuptools: "70" }) })).toHaveLength(1);
    expect(getPendingInstallSteps(dir, steps, { listInstalled: () => ({ pip: "24", fastapi: "1" }) })).toHaveLength(1);

    // Everything required is installed: done.
    expect(getPendingInstallSteps(dir, steps, { listInstalled: () => ({ pip: "24", fastapi: "1", uvicorn: "1" }) })).toHaveLength(0);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("create-venv is pending for an empty .venv folder and done once the interpreter exists", () => {
    const dir = mkTempDir();
    const steps = [{ id: "create-venv", label: "venv", command: "python", args: ["-m", "venv", ".venv"] }];
    fs.mkdirSync(path.join(dir, ".venv"));
    expect(getPendingInstallSteps(dir, steps)).toHaveLength(1);
    const py = venvPython(path.join(dir, ".venv"));
    fs.mkdirSync(path.dirname(py), { recursive: true });
    fs.writeFileSync(py, "");
    expect(getPendingInstallSteps(dir, steps)).toHaveLength(0);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("Installer", () => {
  it("actually creates a real virtual environment on disk and reports success", async () => {
    const dir = mkTempDir();
    const installer = new Installer();
    const statuses: ProcessStatus[] = [];
    installer.on("status", (_id, s) => statuses.push(s));

    const success = await installer.runInstallSteps("proj-1", dir, [
      { id: "create-venv", label: "Create venv", command: process.platform === "win32" ? "python" : "python3", args: ["-m", "venv", ".venv"] }, // "python3" is the Microsoft Store stub on Windows
    ]);

    expect(success).toBe(true);
    expect(statuses).toEqual(["installing", "stopped"]);
    expect(fs.existsSync(path.join(dir, ".venv"))).toBe(true);

    fs.rmSync(dir, { recursive: true, force: true });
  }, 120000); // venv + ensurepip routinely takes 20-60 s on Windows (antivirus scanning)

  it("aborts remaining steps and reports error when a step fails", async () => {
    const dir = mkTempDir();
    const installer = new Installer();
    const statuses: ProcessStatus[] = [];
    const logs: LogEvent[] = [];
    installer.on("status", (_id, s) => statuses.push(s));
    installer.on("log", (l) => logs.push(l));

    const success = await installer.runInstallSteps("proj-2", dir, [
      { id: "will-fail", label: "Failing step", command: "bash", args: ["-c", "exit 1"] },
      { id: "should-not-run", label: "Should not run", command: "bash", args: ["-c", "echo SHOULD_NOT_APPEAR"] },
    ]);

    expect(success).toBe(false);
    expect(statuses).toEqual(["installing", "error"]);
    expect(logs.some((l) => l.chunk.includes("SHOULD_NOT_APPEAR"))).toBe(false);

    fs.rmSync(dir, { recursive: true, force: true });
  });
});
