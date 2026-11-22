import { spawn, type ChildProcess } from "node:child_process";
import * as path from "node:path";
import { EventEmitter } from "node:events";
import { stripAnsi } from "../../shared/ansi";
import type { LogEvent, ProcessStatus, StartCommand } from "../../shared/types";
import { killProcessTree } from "./processTree";
import { prepareSpawn } from "../utils/platformCommand";
import { explainExit } from "./explainExit";
import { redactSecrets } from "../utils/redact";

/** One running (or finished) service of a project: a single start command and its process. */
interface ManagedService {
  commandId: string;
  spec: StartCommand;
  child: ChildProcess;
  cwd: string;
  startedAt: Date;
  exitedAt: Date | null;
  exitCode: number | null;
  signal: string | null;
  /** true once we asked this service to stop, so its exit is not mistaken for a crash */
  stopping: boolean;
  tail: string[];
  lastError: string | null;
}

interface ManagedGroup {
  status: ProcessStatus;
  services: ManagedService[];
  /** True once stop() has been called for the whole project. */
  stopping: boolean;
  startedAt: Date;
  projectPath: string;
}

export interface ServiceProcessInfo {
  commandId: string;
  pid: number | null;
  alive: boolean;
  startedAt: string;
  exitedAt: string | null;
  exitCode: number | null;
  signal: string | null;
  lastError: string | null;
}

/** Where launched processes are recorded so leftovers can be found after a crash. */
export interface ProcessRecorder {
  record(p: { projectId: string; projectPath: string; commandId: string; pid: number; startedAtMs: number }): void;
  remove(pid: number): void;
}

const GRACEFUL_STOP_TIMEOUT_MS = 3000;
const TAIL_LINES = 30;

export declare interface ProcessManager {
  on(event: "log", listener: (log: LogEvent) => void): this;
  on(event: "status", listener: (projectId: string, status: ProcessStatus) => void): this;
  emit(event: "log", log: LogEvent): boolean;
  emit(event: "status", projectId: string, status: ProcessStatus): boolean;
}

/**
 * Owns every currently-running project process. One instance lives for the
 * lifetime of the Electron main process. Nothing outside this class ever
 * touches a ChildProcess directly, so "kill everything for project X" can
 * never accidentally reach process Y's node.exe.
 *
 * A project is a set of services (one per start command). Services can be started, stopped and restarted
 * individually; a service that is already alive is never launched a second time.
 */
export class ProcessManager extends EventEmitter {
  private groups = new Map<string, ManagedGroup>();

  constructor(private recorder: ProcessRecorder | null = null) {
    super();
  }

  getStatus(projectId: string): ProcessStatus {
    return this.groups.get(projectId)?.status ?? "stopped";
  }

  isRunning(projectId: string): boolean {
    return this.getStatus(projectId) === "running";
  }

  /** PIDs of every currently-alive process for a project (used by the Health panel for CPU/RAM). */
  getPids(projectId: string): number[] {
    return (this.groups.get(projectId)?.services ?? []).filter((s) => alive(s) && s.child.pid != null).map((s) => s.child.pid!);
  }

  /** Every alive PID across all projects (used to keep this session's own processes out of the orphan list). */
  allPids(): number[] {
    return [...this.groups.keys()].flatMap((id) => this.getPids(id));
  }

  getStartedAt(projectId: string): Date | null {
    return this.groups.get(projectId)?.startedAt ?? null;
  }

  /** Per-service process facts: pid, uptime source, exit code and why it last failed. */
  getServices(projectId: string): ServiceProcessInfo[] {
    return (this.groups.get(projectId)?.services ?? []).map((s) => ({
      commandId: s.commandId,
      pid: s.child.pid ?? null,
      alive: alive(s),
      startedAt: s.startedAt.toISOString(),
      exitedAt: s.exitedAt?.toISOString() ?? null,
      exitCode: s.exitCode,
      signal: s.signal,
      lastError: s.lastError,
    }));
  }

  hasLiveService(projectId: string, commandId: string): boolean {
    return (this.groups.get(projectId)?.services ?? []).some((s) => s.commandId === commandId && alive(s));
  }

  /**
   * Starts the commands that are not already running. Nothing is launched twice: services that are alive are left
   * alone, and if every command is alive the request is ignored.
   */
  start(projectId: string, projectPath: string, commands: StartCommand[]): void {
    // Build every command line first: an unsafe argument must fail before anything is spawned.
    const prepared = commands.map((c) => prepareSpawn(c.command, c.args));
    if (commands.length === 0) {
      this.setStatus(projectId, "error");
      this.log(projectId, "system", "system", "No start commands were provided for this project.");
      return;
    }
    const group = this.ensureGroup(projectId, projectPath);
    const todo = commands.map((c, i) => ({ c, p: prepared[i] })).filter(({ c }) => !this.hasLiveService(projectId, c.id));
    if (todo.length === 0) {
      this.log(projectId, "system", "system", "Start requested but project is already running — ignored.");
      return;
    }
    group.stopping = false;
    for (const { c, p } of todo) this.spawnService(projectId, group, c, p);
    this.setStatus(projectId, this.compute(group));
  }

  /** Starts one service. Returns false (and launches nothing) if that service is already alive. */
  startService(projectId: string, projectPath: string, cmd: StartCommand): boolean {
    const prepared = prepareSpawn(cmd.command, cmd.args);
    if (this.hasLiveService(projectId, cmd.id)) {
      this.log(projectId, cmd.id, "system", "Service is already running — start ignored.");
      return false;
    }
    const group = this.ensureGroup(projectId, projectPath);
    group.stopping = false;
    this.spawnService(projectId, group, cmd, prepared);
    this.setStatus(projectId, this.compute(group));
    return true;
  }

  /** Stops one service (and only its own process tree). Returns false if it was not running. */
  stopService(projectId: string, commandId: string): boolean {
    const group = this.groups.get(projectId);
    const svc = group?.services.find((s) => s.commandId === commandId && alive(s));
    if (!group || !svc) return false;
    this.terminate(projectId, svc);
    this.runStopCommand(svc.spec, svc.cwd);
    this.setStatus(projectId, this.compute(group));
    return true;
  }

  /** Stops every process belonging to this project. Never touches any other project's processes. */
  stop(projectId: string): void {
    const group = this.groups.get(projectId);
    if (!group) return;
    group.stopping = true;
    for (const svc of group.services) {
      if (svc.child.pid == null || svc.exitedAt) continue;
      this.terminate(projectId, svc);
      this.runStopCommand(svc.spec, svc.cwd);
    }
    this.setStatus(projectId, "stopped");
  }

  /** Stops every running project (used when the app quits so nothing is left orphaned). */
  stopAll(): void {
    for (const [projectId, group] of this.groups) {
      if (group.status === "running" || group.status === "error" || group.services.some(alive)) this.stop(projectId);
    }
  }

  private ensureGroup(projectId: string, projectPath: string): ManagedGroup {
    const existing = this.groups.get(projectId);
    if (existing && existing.services.some(alive)) return existing;
    const group: ManagedGroup = { status: "running", services: [], stopping: false, startedAt: new Date(), projectPath };
    this.groups.set(projectId, group);
    return group;
  }

  private spawnService(projectId: string, group: ManagedGroup, cmd: StartCommand, p: ReturnType<typeof prepareSpawn>): void {
    const cwd = path.resolve(group.projectPath, cmd.cwd ?? ".");
    const child = spawn(p.file, p.args, {
      cwd,
      env: { ...process.env, ...cmd.env },
      // .cmd-based tools (npm etc., see resolveCommand) can't be launched
      // directly by Windows without going through a command interpreter —
      // shell: true handles that. Harmless on other platforms.
      shell: p.shell,
      // Not detached on Windows (taskkill /T handles the tree via the PID alone);
      // detached on POSIX so the whole group can be signalled together if needed.
      detached: process.platform !== "win32",
    });
    const svc: ManagedService = { commandId: cmd.id, spec: cmd, child, cwd, startedAt: new Date(), exitedAt: null, exitCode: null, signal: null, stopping: false, tail: [], lastError: null };
    group.services = [...group.services.filter((s) => s.commandId !== cmd.id), svc];
    if (child.pid != null) this.recorder?.record({ projectId, projectPath: group.projectPath, commandId: cmd.id, pid: child.pid, startedAtMs: svc.startedAt.getTime() });
    this.wire(projectId, svc, group);
  }

  /** SIGTERM the service's tree now, SIGKILL if it is still alive after the grace period. */
  private terminate(projectId: string, svc: ManagedService): void {
    svc.stopping = true;
    if (svc.child.pid == null) return;
    this.log(projectId, svc.commandId, "system", "Stopping…");
    killProcessTree(svc.child.pid, "SIGTERM");
    const pid = svc.child.pid;
    setTimeout(() => forceKillIfAlive(pid), GRACEFUL_STOP_TIMEOUT_MS).unref();
    // The timer above never fires if the app quits right now, so a program that ignores SIGTERM would outlive SG Starter.
    if (!this.quitHook) {
      this.quitHook = true;
      process.once("exit", () => this.groups.forEach((g) => g.services.forEach((s) => s.child.pid != null && forceKillIfAlive(s.child.pid))));
    }
  }
  private quitHook = false;

  private runStopCommand(cmd: StartCommand, cwd: string): void {
    if (!cmd.stopCommand) return;
    try {
      const sp = prepareSpawn(cmd.stopCommand.command, cmd.stopCommand.args);
      const stopper = spawn(sp.file, sp.args, { cwd, stdio: "ignore", shell: sp.shell, detached: true });
      stopper.on("error", () => {});
      stopper.unref();
    } catch {
      // best-effort cleanup command
    }
  }

  private wire(projectId: string, svc: ManagedService, group: ManagedGroup): void {
    const feed = (stream: "stdout" | "stderr", chunk: Buffer) => {
      // Credentials a program prints (URL passwords, tokens, KEY=secret) never reach the log, the saved log files or error messages.
      const text = redactSecrets(chunk.toString());
      svc.tail = [...svc.tail, ...text.split(/\r?\n/).filter(Boolean).map((l) => l.slice(0, 500))].slice(-TAIL_LINES);
      this.log(projectId, svc.commandId, stream, text);
    };
    svc.child.stdout?.on("data", (c: Buffer) => feed("stdout", c));
    svc.child.stderr?.on("data", (c: Buffer) => feed("stderr", c));

    svc.child.on("error", (err) => {
      svc.lastError = `Failed to start: ${err.message}`;
      this.log(projectId, svc.commandId, "system", svc.lastError);
      if (!svc.stopping && !group.stopping) this.setStatus(projectId, "error");
    });

    svc.child.on("exit", (code, signal) => {
      svc.exitedAt = new Date();
      svc.exitCode = code;
      svc.signal = signal;
      if (svc.child.pid != null) this.recorder?.remove(svc.child.pid);
      this.log(projectId, svc.commandId, "system", `Process exited (code=${code}, signal=${signal ?? "none"})`);

      if (group.stopping || svc.stopping) return; // Expected — we asked for this.
      if (code !== 0) svc.lastError = explainExit(code, signal, svc.tail);
      // A crash of one service while others are up marks the project "error"; a clean exit of the last one is "stopped".
      this.setStatus(projectId, this.compute(group));
    });
  }

  /** Project status from its services: error if any crashed on its own, running if any is alive, else stopped. */
  private compute(group: ManagedGroup): ProcessStatus {
    if (group.stopping) return "stopped";
    const crashed = group.services.some((s) => s.exitedAt !== null && !s.stopping && s.exitCode !== 0);
    if (crashed) return "error";
    return group.services.some(alive) ? "running" : "stopped";
  }

  private setStatus(projectId: string, status: ProcessStatus): void {
    const group = this.groups.get(projectId);
    if (group) group.status = status;
    this.emit("status", projectId, status);
  }

  private log(projectId: string, commandId: string, stream: LogEvent["stream"], chunk: string): void {
    this.emit("log", { projectId, commandId, stream, chunk: stripAnsi(chunk), timestamp: new Date().toISOString() });
  }
}

/** Alive and not already being stopped: a service we are killing no longer counts as "running" for launch decisions. */
const alive = (s: ManagedService): boolean => s.exitedAt === null && s.child.exitCode === null && !s.stopping;

/** SIGKILLs the process tree of `pid` if it is still alive (it ignored the polite SIGTERM). */
export function forceKillIfAlive(pid: number): void {
  if (isAlive(pid)) killProcessTree(pid, "SIGKILL");
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
