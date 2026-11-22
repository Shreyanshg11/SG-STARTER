import { contextBridge, ipcRenderer, webUtils } from "electron";
import type {
  AboutInfo,
  PortRow,
  RunningProject,
  SetupPlan,
  OrphanProcess,
  ServicesOverview,
  InstallFailure,
  PythonCompatReport,
  AppSettings,
  EnvFileData,
  PortUsage,
  LogEvent,
  ProcessStatus,
  ProjectConfig,
  ProjectHealthSnapshot,
  ProjectRegistryEntry,
} from "../shared/types";
import type { ActionResult } from "../main/actions/quickActions";
import type { UpdateCheckResult } from "../main/setup/updateChecker";

export type OpenProjectResult =
  | { detected: false; projectPath: string; candidates?: { path: string; displayName: string }[]; notice?: string }
  | { detected: true; config: ProjectConfig; isFirstRun: boolean; notice?: string };

export interface StartProjectResult {
  needsTrust?: { commands: string[] };
  status: ProcessStatus;
  error?: string;
}

export interface SgStarterApi {
  /** Opens a native folder picker, then detects/loads/registers the chosen project. Null if the user cancels. */
  addProject(): Promise<OpenProjectResult | null>;
  /** Picks a .zip, extracts it once (no manual unzip), then detects/loads/registers it. Null if cancelled. */
  addZip(): Promise<OpenProjectResult | null>;
  /** Handles a dropped .zip or folder given its filesystem path. */
  addFromPath(path: string): Promise<OpenProjectResult>;
  /** Filesystem path of a dropped File (File.path no longer exists in modern Electron). */
  getPathForFile(file: File): string;
  /** Re-opens an already-registered project (e.g. clicking a dashboard card) — no dialog. */
  openProject(projectPath: string): Promise<OpenProjectResult>;
  /** Clones a git URL (or owner/repo) into ~/.sgstarter/repos and opens it. */
  cloneRepo(url: string): Promise<OpenProjectResult | { error: string }>;
  /** Starts every pinned project; returns how many were kicked off. */
  startPinned(): Promise<{ started: number; needReview: number }>;
  /** Why the last install failed, with recovery steps (output already redacted). Null if none. */
  getInstallFailure(projectId: string): Promise<InstallFailure | null>;
  /** Per-service state, ports, URLs, uptime, last error and real health. */
  getServices(projectId: string, projectPath: string): Promise<ServicesOverview>;
  startService(projectId: string, projectPath: string, commandId: string): Promise<StartProjectResult>;
  stopService(projectId: string, projectPath: string, commandId: string): Promise<{ stopped: boolean }>;
  restartService(projectId: string, projectPath: string, commandId: string): Promise<StartProjectResult>;
  restartProject(projectId: string, projectPath: string): Promise<StartProjectResult>;
  openServiceUrl(projectId: string, projectPath: string, commandId: string): Promise<{ opened: boolean }>;
  /** Writes one planned variable to .env.local after a native confirmation. */
  applyEnvSync(projectId: string, projectPath: string, serviceId: string, variable: string): Promise<{ applied: boolean; reason?: string; restartRecommended?: boolean }>;
  /** Leftover processes from an earlier session that SG Starter itself launched. */
  getSetupPlan(projectId: string, projectPath: string): Promise<SetupPlan>;
  getRunningOverview(): Promise<RunningProject[]>;
  getPortsOverview(): Promise<PortRow[]>;
  getAbout(): Promise<AboutInfo>;
  getOrphans(): Promise<OrphanProcess[]>;
  stopOrphans(): Promise<{ stopped: number }>;
  /** Python 3.12/3.13 compatibility for each Python folder of a project. */
  getPythonCompat(projectPath: string): Promise<PythonCompatReport[]>;
  /** Opens the native review dialog in the main process; resolves trusted:true only if the user approved. */
  trustProject(projectId: string): Promise<{ trusted: boolean; reason?: string }>;
  exportZip(projectPath: string): Promise<{ saved: boolean; path?: string; files?: number; error?: string }>;
  envTargets(projectPath: string): Promise<string[]>;
  readEnv(projectPath: string, dir: string): Promise<EnvFileData>;
  writeEnv(projectPath: string, dir: string, content: string): Promise<{ saved: boolean; error?: string; restartRecommended?: boolean }>;
  getCommands(projectPath: string): Promise<{ startText: string; installText: string; ports: string } | null>;
  saveCommands(args: { projectPath: string; startText: string; installText: string; ports: string }): Promise<ProjectConfig | { error: string }>;
  inspectPorts(ports: number[]): Promise<PortUsage[]>;
  killPid(pid: number): Promise<{ ok: boolean; error?: string }>;
  startTunnel(projectId: string, fallbackPort: number): Promise<{ url?: string; error?: string }>;
  stopTunnel(projectId: string): Promise<{ stopped: boolean }>;
  getTunnel(projectId: string): Promise<string | null>;
  getSettings(): Promise<AppSettings>;
  setSettings(patch: Partial<AppSettings>): Promise<AppSettings>;
  listProjects(): Promise<ProjectRegistryEntry[]>;
  togglePin(projectId: string, pinned: boolean): Promise<ProjectRegistryEntry | null>;
  removeProject(projectId: string): Promise<{ removed: boolean }>;
  /**
   * Starts a project. Main reads the persisted config itself (single source
   * of truth), checks required system tools, runs any still-pending install
   * steps, then launches the dev server(s) — all as one call, matching the
   * "press Start, everything happens automatically" behavior from the spec.
   */
  startProject(projectId: string, projectPath: string): Promise<StartProjectResult>;
  stopProject(projectId: string): Promise<{ status: ProcessStatus }>;
  getProjectStatus(projectId: string): Promise<{ status: ProcessStatus }>;
  onLog(callback: (log: LogEvent) => void): () => void;
  onStatusChange(callback: (event: { projectId: string; status: ProcessStatus }) => void): () => void;
  readLog(projectPath: string, bucket: string, options?: { search?: string; limit?: number }): Promise<string[]>;
  downloadLog(projectPath: string, bucket: string): Promise<{ saved: boolean; path?: string }>;
  getProjectHealth(projectPath: string): Promise<ProjectHealthSnapshot | null>;
  openFolder(projectPath: string): Promise<ActionResult>;
  openInBrowser(projectId: string): Promise<ActionResult>;
  openEditor(editor: "code" | "cursor", projectPath: string): Promise<ActionResult>;
  openTerminal(projectPath: string): Promise<ActionResult>;
  openGitHub(projectPath: string): Promise<ActionResult>;
  checkUpdates(projectPath: string): Promise<UpdateCheckResult>;
  runUpdate(projectId: string, projectPath: string, ecosystem: "npm" | "pip"): Promise<{ success: boolean }>;
}

const api: SgStarterApi = {
  addProject: () => ipcRenderer.invoke("project:add"),
  addZip: () => ipcRenderer.invoke("project:addZip"),
  addFromPath: (p: string) => ipcRenderer.invoke("project:addFromPath", p),
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
  openProject: (projectPath: string) => ipcRenderer.invoke("project:open", projectPath),
  cloneRepo: (url: string) => ipcRenderer.invoke("project:clone", url),
  startPinned: () => ipcRenderer.invoke("project:startPinned"),
  getInstallFailure: (projectId: string) => ipcRenderer.invoke("install:lastFailure", projectId),
  getServices: (projectId: string, projectPath: string) => ipcRenderer.invoke("services:get", { projectId, projectPath }),
  startService: (projectId: string, projectPath: string, commandId: string) => ipcRenderer.invoke("service:start", { projectId, projectPath, commandId }),
  stopService: (projectId: string, projectPath: string, commandId: string) => ipcRenderer.invoke("service:stop", { projectId, projectPath, commandId }),
  restartService: (projectId: string, projectPath: string, commandId: string) => ipcRenderer.invoke("service:restart", { projectId, projectPath, commandId }),
  restartProject: (projectId: string, projectPath: string) => ipcRenderer.invoke("project:restart", { projectId, projectPath }),
  openServiceUrl: (projectId: string, projectPath: string, commandId: string) => ipcRenderer.invoke("service:openUrl", { projectId, projectPath, commandId }),
  applyEnvSync: (projectId: string, projectPath: string, serviceId: string, variable: string) => ipcRenderer.invoke("env:applySync", { projectId, projectPath, serviceId, variable }),
  getSetupPlan: (projectId: string, projectPath: string) => ipcRenderer.invoke("project:setupPlan", { projectId, projectPath }),
  getRunningOverview: () => ipcRenderer.invoke("processes:overview"),
  getPortsOverview: () => ipcRenderer.invoke("ports:overview"),
  getAbout: () => ipcRenderer.invoke("about:info"),
  getOrphans: () => ipcRenderer.invoke("orphans:list"),
  stopOrphans: () => ipcRenderer.invoke("orphans:stop"),
  getPythonCompat: (projectPath: string) => ipcRenderer.invoke("python:compat", projectPath),
  trustProject: (projectId: string) => ipcRenderer.invoke("project:trust", projectId),
  exportZip: (projectPath: string) => ipcRenderer.invoke("project:exportZip", projectPath),
  envTargets: (projectPath: string) => ipcRenderer.invoke("env:targets", projectPath),
  readEnv: (projectPath: string, dir: string) => ipcRenderer.invoke("env:read", { projectPath, dir }),
  writeEnv: (projectPath: string, dir: string, content: string) => ipcRenderer.invoke("env:write", { projectPath, dir, content }),
  getCommands: (projectPath: string) => ipcRenderer.invoke("commands:get", projectPath),
  saveCommands: (args) => ipcRenderer.invoke("commands:save", args),
  inspectPorts: (ports: number[]) => ipcRenderer.invoke("ports:inspect", ports),
  killPid: (pid: number) => ipcRenderer.invoke("ports:kill", pid),
  startTunnel: (projectId: string, fallbackPort: number) => ipcRenderer.invoke("tunnel:start", { projectId, fallbackPort }),
  stopTunnel: (projectId: string) => ipcRenderer.invoke("tunnel:stop", projectId),
  getTunnel: (projectId: string) => ipcRenderer.invoke("tunnel:get", projectId),
  getSettings: () => ipcRenderer.invoke("settings:get"),
  setSettings: (patch) => ipcRenderer.invoke("settings:set", patch),
  listProjects: () => ipcRenderer.invoke("registry:list"),
  togglePin: (projectId: string, pinned: boolean) => ipcRenderer.invoke("registry:togglePin", projectId, pinned),
  removeProject: (projectId: string) => ipcRenderer.invoke("registry:remove", projectId),
  startProject: (projectId, projectPath) => ipcRenderer.invoke("project:start", { projectId, projectPath }),
  stopProject: (projectId: string) => ipcRenderer.invoke("project:stop", projectId),
  getProjectStatus: (projectId: string) => ipcRenderer.invoke("project:status", projectId),
  onLog: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, log: LogEvent) => callback(log);
    ipcRenderer.on("process:log", listener);
    return () => ipcRenderer.removeListener("process:log", listener);
  },
  onStatusChange: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: { projectId: string; status: ProcessStatus }) =>
      callback(payload);
    ipcRenderer.on("process:status", listener);
    return () => ipcRenderer.removeListener("process:status", listener);
  },
  readLog: (projectPath, bucket, options) => ipcRenderer.invoke("logs:read", { projectPath, bucket, ...options }),
  downloadLog: (projectPath, bucket) => ipcRenderer.invoke("logs:download", { projectPath, bucket }),
  getProjectHealth: (projectPath: string) => ipcRenderer.invoke("project:health", projectPath),
  openFolder: (projectPath: string) => ipcRenderer.invoke("actions:openFolder", projectPath),
  openInBrowser: (projectId: string) => ipcRenderer.invoke("actions:openBrowser", { projectId }),
  openEditor: (editor, projectPath) => ipcRenderer.invoke("actions:openEditor", { editor, projectPath }),
  openTerminal: (projectPath: string) => ipcRenderer.invoke("actions:openTerminal", projectPath),
  openGitHub: (projectPath: string) => ipcRenderer.invoke("actions:openGitHub", projectPath),
  checkUpdates: (projectPath: string) => ipcRenderer.invoke("project:checkUpdates", projectPath),
  runUpdate: (projectId, projectPath, ecosystem) =>
    ipcRenderer.invoke("project:runUpdate", { projectId, projectPath, ecosystem }),
};

contextBridge.exposeInMainWorld("sgStarter", api);
