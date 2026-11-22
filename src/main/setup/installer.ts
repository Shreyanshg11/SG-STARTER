import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { EventEmitter } from "node:events";
import type { InstallFailure, InstallStep, LogEvent, ProcessStatus } from "../../shared/types";
import { prepareSpawn } from "../utils/platformCommand";
import { redactSecrets } from "../utils/redact";
import { stripAnsi } from "../../shared/ansi";
import { applyInstallPolicy } from "../security/installPolicy";
import { classifyInstallFailure } from "./installClassifier";
import { checkLockedDeps, checkPythonDeps, venvPython, type InstalledMap } from "./pythonDeps";
import { baseCommand } from "./toolHints";

export declare interface Installer {
  on(event: "log", listener: (log: LogEvent) => void): this;
  on(event: "status", listener: (projectId: string, status: ProcessStatus) => void): this;
  on(event: "failure", listener: (failure: InstallFailure) => void): this;
  emit(event: "log", log: LogEvent): boolean;
  emit(event: "status", projectId: string, status: ProcessStatus): boolean;
  emit(event: "failure", failure: InstallFailure): boolean;
}

export interface PendingDeps {
  /** Test seam: replaces the call into the venv interpreter. */
  listInstalled?: (venvDir: string) => InstalledMap | null;
}

/** A venv counts as present only if its interpreter exists — an empty .venv folder does not. */
export function hasValidVenv(cwd: string): boolean {
  return fs.existsSync(venvPython(path.join(cwd, ".venv")));
}

const NODE_PMS = new Set(["npm", "pnpm", "yarn", "bun"]);
const NODE_INSTALL = new Set(["install", "i", "ci"]);
const isPipInstall = (step: InstallStep): boolean =>
  step.id === "pip-install" || step.id === "pip-update" || (/(^|[\\/])pip(\.exe)?$/i.test(step.command) && step.args.includes("install"));

/**
 * Decides which install steps still need to run.
 *  - npm/pnpm/yarn/bun install: skipped if node_modules (or Yarn PnP's .pnp.cjs) exists
 *  - venv creation: skipped only if the venv's interpreter exists
 *  - pip install: skipped only if the venv interpreter reports the required distributions
 *  - uv / Poetry / Pipenv: skipped only if .venv holds every package the lockfile lists
 *  - composer / dotnet restore: skipped if their output folder exists; bundle install and docker build always run
 */
export function getPendingInstallSteps(projectPath: string, steps: InstallStep[], deps: PendingDeps = {}): InstallStep[] {
  return steps.filter((step) => {
    const cwd = path.resolve(projectPath, step.cwd ?? ".");
    const base = baseCommand(step.command);

    if (NODE_PMS.has(base) && (step.args.length === 0 ? base === "yarn" : NODE_INSTALL.has(step.args[0]))) {
      return !fs.existsSync(path.join(cwd, "node_modules")) && !fs.existsSync(path.join(cwd, ".pnp.cjs"));
    }
    if (step.id === "uv-sync" || step.id === "poetry-install" || step.id === "pipenv-install") {
      const tool = step.id === "uv-sync" ? "uv" : step.id === "poetry-install" ? "poetry" : "pipenv";
      return checkLockedDeps(cwd, tool, deps.listInstalled).state !== "ok";
    }
    if (step.id === "composer-install") return !fs.existsSync(path.join(cwd, "vendor", "autoload.php"));
    if (step.id === "dotnet-restore") return !fs.existsSync(path.join(cwd, "obj", "project.assets.json"));

    if (step.id === "create-venv") return !hasValidVenv(cwd);

    if (isPipInstall(step)) {
      const rIdx = step.args.indexOf("-r");
      const file = rIdx >= 0 && step.args[rIdx + 1] ? step.args[rIdx + 1] : "requirements.txt";
      const { state } = checkPythonDeps(cwd, file, deps.listInstalled);
      return state === "no-venv" || state === "missing" || state === "mismatch";
    }

    if (step.args.includes("venv") || step.command.includes(".venv")) return !hasValidVenv(cwd);

    return true; // Unknown step type — safer to run it than silently skip it.
  });
}

export interface InstallerDeps {
  spawn?: typeof spawn;
  sleep?: (ms: number) => Promise<void>;
  /** Waits before each automatic retry of a transient (network) failure. */
  retryDelaysMs?: number[];
}
interface StepRun {
  ok: boolean;
  exitCode: number | null;
  output: string;
  spawnError?: string;
}

const MAX_CAPTURE = 64 * 1024;
const TAIL_CHARS = 4000;
const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class Installer extends EventEmitter {
  private failures = new Map<string, InstallFailure>();

  constructor(private deps: InstallerDeps = {}) {
    super();
  }

  /** The most recent failed install for a project (output already redacted), or null. */
  getLastFailure(projectId: string): InstallFailure | null {
    return this.failures.get(projectId) ?? null;
  }

  clearFailure(projectId: string): void {
    this.failures.delete(projectId);
  }

  /**
   * Runs steps in order, stopping at the first failure. Resolves true iff every step (or zero steps) succeeded.
   * Output is captured and redacted; failures are classified with recovery instructions. Only transient network
   * failures are retried automatically (same command, same arguments, at most twice); everything else waits for the user.
   */
  async runInstallSteps(projectId: string, projectPath: string, steps: InstallStep[], opts: { restricted?: boolean } = {}): Promise<boolean> {
    this.failures.delete(projectId);
    if (steps.length === 0) return true;

    this.emit("status", projectId, "installing");
    const delays = this.deps.retryDelaysMs ?? [2000, 5000];
    const sleep = this.deps.sleep ?? defaultSleep;

    for (const step of steps) {
      this.log(projectId, step.id, "system", `Running: ${redactSecrets(step.label)}`);
      let attempt = 1;
      let run: StepRun;
      let cls: ReturnType<typeof classifyInstallFailure> | null = null;
      for (;;) {
        run = await this.runStep(projectId, projectPath, step);
        if (run.ok) break;
        cls = classifyInstallFailure({ step, output: run.output, exitCode: run.exitCode, spawnError: run.spawnError, restricted: !!opts.restricted });
        if (cls.retryable && attempt <= delays.length) {
          const wait = delays[attempt - 1];
          this.log(projectId, step.id, "system", `Network problem. Retrying in ${Math.round(wait / 1000)}s (attempt ${attempt + 1} of ${delays.length + 1}).`);
          await sleep(wait);
          attempt++;
          continue;
        }
        break;
      }
      if (run.ok) continue;

      const failure: InstallFailure = {
        projectId, stepId: step.id, stepLabel: redactSecrets(step.label), command: redactSecrets([step.command, ...step.args].join(" ")),
        exitCode: run.exitCode, errorClass: cls!.errorClass, summary: cls!.summary, recovery: cls!.recovery,
        outputTail: redactSecrets(run.output.slice(-TAIL_CHARS)), attempts: attempt, retryable: cls!.retryable, at: new Date().toISOString(),
      };
      this.failures.set(projectId, failure);
      this.log(projectId, step.id, "system", `Setup failed at: ${failure.stepLabel}`);
      this.log(projectId, step.id, "system", `Problem: ${failure.summary}`);
      failure.recovery.forEach((r) => this.log(projectId, step.id, "system", `Hint: ${r}`));
      this.emit("failure", failure);
      this.emit("status", projectId, "error");
      return false;
    }

    this.emit("status", projectId, "stopped"); // "stopped" = ready to Start, not running yet.
    return true;
  }

  /** Runs `npm update` or a pip upgrade for a project, reusing the same log/status plumbing as install. */
  async runUpdate(projectId: string, projectPath: string, ecosystem: "npm" | "pip", allowInstallScripts = false): Promise<boolean> {
    const base: InstallStep =
      ecosystem === "npm"
        ? { id: "npm-update", label: "npm update", command: "npm", args: ["update"] }
        : {
            id: "pip-update",
            label: "pip upgrade",
            command: process.platform === "win32" ? ".venv\\Scripts\\pip" : ".venv/bin/pip",
            args: ["install", "--upgrade", "-r", "requirements.txt"],
          };
    // Restricted unless install scripts were approved: --ignore-scripts / --only-binary, same policy as an install.
    const policy = applyInstallPolicy(base, allowInstallScripts);
    if ("blocked" in policy) {
      this.log(projectId, base.id, "system", policy.blocked);
      return false;
    }
    const step = policy.step;
    this.emit("status", projectId, "updating");

    this.log(projectId, step.id, "system", `Running: ${step.label}`);
    const success = (await this.runStep(projectId, projectPath, step)).ok;
    this.emit("status", projectId, success ? "stopped" : "error");
    return success;
  }

  private runStep(projectId: string, projectPath: string, step: InstallStep): Promise<StepRun> {
    return new Promise((resolve) => {
      const cwd = path.resolve(projectPath, step.cwd ?? ".");
      let sp: ReturnType<typeof prepareSpawn>;
      try {
        sp = prepareSpawn(step.command, step.args);
      } catch (err) {
        this.log(projectId, step.id, "system", (err as Error).message);
        resolve({ ok: false, exitCode: null, output: (err as Error).message, spawnError: (err as Error).message });
        return;
      }
      let output = "";
      let settled = false;
      const done = (r: StepRun) => {
        if (settled) return;
        settled = true;
        resolve(r);
      };
      const capture = (stream: "stdout" | "stderr", chunk: Buffer) => {
        const text = redactSecrets(chunk.toString());
        output = (output + text).slice(-MAX_CAPTURE);
        this.log(projectId, step.id, stream, text);
      };

      const child = (this.deps.spawn ?? spawn)(sp.file, sp.args, { cwd, shell: sp.shell });
      child.stdout?.on("data", (c: Buffer) => capture("stdout", c));
      child.stderr?.on("data", (c: Buffer) => capture("stderr", c));
      child.on("error", (err) => {
        const msg = `Failed to run "${step.command}": ${err.message}`;
        this.log(projectId, step.id, "system", msg);
        done({ ok: false, exitCode: null, output: output + msg, spawnError: `${(err as NodeJS.ErrnoException).code ?? ""} ${err.message}` });
      });
      child.on("exit", (code) => done({ ok: code === 0, exitCode: code, output }));
    });
  }

  private log(projectId: string, commandId: string, stream: LogEvent["stream"], chunk: string): void {
    this.emit("log", { projectId, commandId, stream, chunk: stripAnsi(chunk), timestamp: new Date().toISOString() });
  }
}
