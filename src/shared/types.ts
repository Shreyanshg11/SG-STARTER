/**
 * Shared types between the main (Node) process and the renderer (React) process.
 * Keep this file free of Node-only or DOM-only APIs so it can be imported by both.
 */

export type ProcessStatus = "stopped" | "installing" | "running" | "error" | "updating";

export type LogStream = "stdout" | "stderr" | "system";

/** A single line (or chunk) of output from a running project process. */
export interface LogEvent {
  projectId: string;
  commandId: string;
  stream: LogStream;
  chunk: string;
  timestamp: string;
}

/** Emitted whenever a project's overall run status changes. */
export interface ProjectStatusEvent {
  projectId: string;
  status: ProcessStatus;
}

/** Minimal facts about a project folder, gathered before any detector runs. */
export interface ProjectContext {
  /** Absolute path to the project root. */
  path: string;
  /** Cached listing of top-level file/dir names in the project root (perf: read once, reuse across detectors). */
  entries: string[];
  /** Parsed package.json contents, if present. */
  packageJson: Record<string, unknown> | null;
  /** Parsed pyproject.toml contents, if present (as raw text — detectors do lightweight regex checks). */
  pyprojectToml: string | null;
  /** Raw requirements.txt contents, if present. */
  requirementsTxt: string | null;
  /** Raw Pipfile contents, if present. */
  pipfile: string | null;
  /** Reads a small text file inside the project (no symlinks, size-capped). Null if missing or unsafe. */
  readText(relPath: string): string | null;
}

/** tier1 = implemented and tested end to end; tier2 = experimental (detection + commands tested, launch not verified); tier3 = generic fallback. */
export type SupportTier = "tier1" | "tier2" | "tier3";
export type Ecosystem = "node" | "python" | "jvm" | "dotnet" | "php" | "ruby" | "go" | "rust" | "container";

/** Why a framework was chosen; saved in the project config and shown in the UI. */
export interface DetectionInfo {
  tier: SupportTier;
  confidence: number;
  reasons: string[];
  warnings: string[];
  packageManager?: string;
  pythonTool?: string;
}

/** A single dependency-install step to run during first-run setup. */
export interface InstallStep {
  id: string;
  label: string;
  /** Command to execute, e.g. "npm" */
  command: string;
  /** Arguments, e.g. ["install"] */
  args: string[];
  /** Working directory relative to the project root; defaults to "." */
  cwd?: string;
}

/** The command used to start the project's dev server(s). */
export interface StartCommand {
  id: string;
  label: string;
  command: string;
  args: string[];
  cwd?: string;
  /** Environment variables to merge in (e.g. PORT overrides). */
  env?: Record<string, string>;
  /** Optional command run when the project is stopped (e.g. `docker compose down`). */
  stopCommand?: { command: string; args: string[] };
}

/** What a detector reports when it recognizes a project. */
export interface DetectionResult {
  /** Unique id of the detector that matched, e.g. "react-vite". */
  frameworkId: string;
  /** Human-readable name shown in the UI, e.g. "React + Vite". */
  displayName: string;
  /** 0-100 confidence; used to break ties when multiple detectors match. */
  confidence: number;
  defaultPorts: number[];
  tier: SupportTier;
  ecosystem: Ecosystem;
  /** Evidence that led to this detection, each with the confidence points it contributed. */
  reasons: string[];
  /** Conflicting or weak signals the user should know about. */
  warnings: string[];
  /** False when no way to start the project was found (monorepo scans skip such folders). */
  runnable: boolean;
  /** Node projects: true when package.json defines the start script (false = only the framework CLI fallback). */
  hasStartScript?: boolean;
  /** Node package manager or Python tool chosen, with the reason. */
  packageManager?: string;
  pythonTool?: string;
  getInstallSteps(ctx: ProjectContext): InstallStep[];
  /**
   * Most frameworks start one process. Composite projects (React + FastAPI,
   * MERN, ...) start several — the Process Manager launches every entry in
   * this array and tracks each as its own PID tree, so Stop can take down
   * just the frontend, just the backend, or both.
   */
  getStartCommands(ctx: ProjectContext): StartCommand[];
}

/** The plugin interface every framework detector implements. */
export interface FrameworkDetector {
  /** Unique id, e.g. "react-vite". Must be stable — it's persisted in project config. */
  id: string;
  /** Human-readable name. */
  displayName: string;
  /**
   * Resolves conflicts when multiple detectors match the same project.
   * Higher wins. Composite detectors (e.g. "React + FastAPI") should use
   * a priority higher than either of their constituent single-framework detectors.
   */
  priority: number;
  /** Return a DetectionResult if this detector recognizes the project, otherwise null. */
  detect(ctx: ProjectContext): DetectionResult | null;
}

/** Persisted per-project configuration, stored at <project>/.sgstarter/config.json */
export interface ProjectConfig {
  projectId: string;
  projectPath: string;
  projectName: string;
  frameworkId: string;
  displayName: string;
  ports: number[];
  startCommands: StartCommand[];
  installSteps: InstallStep[];
  pinned: boolean;
  lastRunAt: string | null;
  createdAt: string;
  terminalPreference: "integrated" | "external";
  /** Detection evidence (optional: configs written by older versions do not have it). */
  detection?: DetectionInfo;
}

/** Lightweight record kept in the global registry (~/.sgstarter/global-config.json) for fast dashboard listing — no need to open every project's .sgstarter/config.json just to render a card. */
export interface ProjectRegistryEntry {
  projectId: string;
  projectPath: string;
  projectName: string;
  frameworkId: string;
  displayName: string;
  pinned: boolean;
  lastRunAt: string | null;
  createdAt: string;
  /** Added by registry:list so the dashboard can flag projects that need a trust review. */
  trust?: "trusted" | "review" | "changed" | "environments";
}

export interface AppSettings {
  closeToTray: boolean;
  launchAtLogin: boolean;
  autoStartPinned: boolean;
  autoRestart: boolean;
  notifications: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  closeToTray: false,
  launchAtLogin: false,
  autoStartPinned: false,
  autoRestart: false,
  notifications: true,
};

export interface GlobalConfig {
  projects: ProjectRegistryEntry[];
  settings?: Partial<AppSettings>;
  /** canonical project folder -> what the user approved. Lives outside the project folder on purpose. */
  trusted?: Record<string, TrustRecord>;
}

export interface TrustRecord {
  /** hash of commands, invoked scripts and executed local files */
  fingerprint: string;
  /** hash of dependency manifests / lockfiles / build definitions */
  manifests: string;
  /** environment folders (node_modules, .venv) the user acknowledged, or SG Starter itself created */
  knownEnvs: string[];
  /** true = dependency install scripts (npm lifecycle hooks, pip builds) may run. */
  installScripts: boolean;
}

export interface PortUsage {
  port: number;
  inUse: boolean;
  pid: number | null;
  name: string | null;
}

export interface EnvFileData {
  dir: string;
  exists: boolean;
  content: string;
  /** Keys present in .env.example (or similar) but missing from .env. */
  missingKeys: string[];
  hasExample: boolean;
}

/** Snapshot shown on the Health panel — a mix of static (versions, size) and live (CPU/RAM, uptime) facts. */
export interface ProjectHealthSnapshot {
  versions: { tool: string; installed: boolean; version: string | null }[];
  dependencyCounts: { npm: number | null; python: number | null };
  cpuPercent: number | null;
  memoryMB: number | null;
  projectSizeMB: number | null;
  disk: { totalGB: number; freeGB: number; usedGB: number } | null;
  runningTimeSeconds: number | null;
}

/** Summary shown on a dashboard project card. */
export interface ProjectSummary {
  projectId: string;
  projectName: string;
  projectPath: string;
  displayName: string;
  status: ProcessStatus;
  pinned: boolean;
  lastRunAt: string | null;
}

export type InstallErrorClass =
  | "tool-missing" | "network" | "auth" | "permission" | "disk-full" | "dependency-conflict" | "no-matching-version"
  | "python-version" | "build-failed" | "needs-install-scripts" | "lockfile-mismatch" | "package-manager-mismatch" | "unknown";

/** What went wrong in an install step, in terms a user can act on. Output is already redacted. */
export interface InstallFailure {
  projectId: string;
  stepId: string;
  stepLabel: string;
  command: string;
  exitCode: number | null;
  errorClass: InstallErrorClass;
  summary: string;
  recovery: string[];
  outputTail: string;
  attempts: number;
  retryable: boolean;
  at: string;
}

export interface PythonRuntimeReport {
  version: string;
  command: string;
  satisfiesConstraint: boolean | null;
  packageIssues: string[];
}
export interface PythonCompatReport {
  dir: string;
  tool: string;
  constraint: string | null;
  constraintSource: string | null;
  runtimes: PythonRuntimeReport[];
  /** 3.12 / 3.13 verdicts even when that interpreter is not installed. */
  targets: { version: string; installed: boolean; satisfiesConstraint: boolean | null; packageIssues: string[] }[];
  recommendations: string[];
  heuristicNote: string;
}

// ---------- services, ports, health (Phase 5) ----------

export interface PortOwner {
  pid: number | null;
  name: string | null;
}
export interface PortAssignment {
  serviceId: string;
  /** the port the project asks for (null: the service has no known port) */
  desired: number | null;
  /** the port it will really use */
  actual: number | null;
  changed: boolean;
  /** true when no free port was found; the service will probably fail to start */
  failed: boolean;
  reason: string;
  owner: PortOwner | null;
}

/** stopped < started (process alive) < listening (port accepts connections) < responding (HTTP answers) < healthy (HTTP success). */
export type HealthState = "stopped" | "started" | "listening" | "responding" | "healthy" | "unhealthy";
export interface ServiceHealth {
  state: HealthState;
  port: number | null;
  url: string | null;
  httpStatus: number | null;
  checkedPath: string | null;
  detail: string;
  checkedAt: string;
}

export interface EnvSyncItem {
  serviceId: string;
  /** folder (relative to the project) whose env files declare the variable */
  dir: string;
  variable: string;
  declaredValue: string;
  value: string;
  file: string;
  backendId: string;
  reason: string;
}

export type ServiceRunState = "running" | "stopped" | "crashed";
export interface ServiceSnapshot {
  id: string;
  label: string;
  role: "frontend" | "backend" | "other";
  state: ServiceRunState;
  pid: number | null;
  childPids: number[];
  uptimeSeconds: number | null;
  exitCode: number | null;
  lastError: string | null;
  assignment: PortAssignment | null;
  url: string | null;
  health: ServiceHealth;
}
export interface ServicesOverview {
  services: ServiceSnapshot[];
  envSyncs: EnvSyncItem[];
  warnings: string[];
}

export interface OrphanProcess {
  pid: number;
  projectId: string;
  projectPath: string;
  commandId: string;
  startedAt: string;
}

// ---------- setup wizard, running processes, port manager, about (Phase 6) ----------

export interface ToolStatus {
  tool: string;
  installed: boolean;
  version: string | null;
  hint?: string;
}
export interface SetupStepInfo {
  id: string;
  label: string;
  /** the command line, with secrets masked */
  command: string;
  cwd: string;
  /** done = nothing to do; pending = will run; restricted = will run without install scripts; blocked = cannot run until install scripts are approved */
  state: "done" | "pending" | "restricted" | "blocked";
  note: string | null;
}
export interface SetupPlan {
  frameworkName: string;
  detection: DetectionInfo | null;
  trust: { state: "trusted" | "review" | "changed" | "environments"; installScripts: boolean };
  tools: ToolStatus[];
  installSteps: SetupStepInfo[];
  startCommands: string[];
  ports: PortAssignment[];
  env: {
    targets: { dir: string; exists: boolean; missingKeys: string[]; hasExample: boolean }[];
    syncs: EnvSyncItem[];
    warnings: string[];
  };
  /** things that stop a start from working, in plain words */
  blockers: string[];
  ready: boolean;
}

export interface RunningService {
  id: string;
  label: string;
  pid: number | null;
  port: number | null;
  url: string | null;
  uptimeSeconds: number | null;
  childCount: number;
}
export interface RunningProject {
  projectId: string;
  projectName: string;
  projectPath: string;
  services: RunningService[];
}

export interface PortRow {
  projectId: string;
  projectName: string;
  serviceId: string;
  desired: number | null;
  /** the port in use (running services) or planned (stopped ones) */
  port: number | null;
  running: boolean;
  inUse: boolean;
  owner: PortOwner | null;
  /** other registered projects whose services want the same configured port */
  conflictsWith: string[];
}

export interface AboutInfo {
  version: string;
  electron: string;
  chrome: string;
  node: string;
  platform: string;
  arch: string;
  dataDir: string;
  frameworks: { tier1: { id: string; name: string }[]; tier2: { id: string; name: string }[]; tier3: { id: string; name: string }[] };
  protections: string[];
}
