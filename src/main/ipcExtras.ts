import { BrowserWindow, dialog, ipcMain } from "electron";
import * as path from "node:path";
import type { AppSettings, ProjectConfig } from "../shared/types";
import type { OpenProjectResult } from "../preload/preload";
import { readProjectConfig, writeProjectConfig } from "./config/projectConfig";
import { getSettings, updateSettings } from "./config/settings";
import { cloneRepo } from "./extras/gitClone";
import { exportProjectZip } from "./extras/exportZip";
import { listEnvTargets, readEnv, writeEnv } from "./extras/envFile";
import { inspectPorts, killPid } from "./extras/portInspector";
import { getTunnelUrl, startTunnel, stopTunnel, tunnelTool } from "./extras/tunnelManager";
import { confirmTunnel } from "./extras/tunnelConfirm";
import { assertRegisteredProject } from "./security/pathGuard";
import { listRegisteredProjects } from "./config/projectRegistry";
import { reviewAndApprove } from "./security/approval";
import { buildPythonCompatReport } from "./setup/pythonCompat";
import { resolveInsideProject } from "./utils/pathKey";
import type { InstallFailure } from "../shared/types";
import { formatCommands, parseCommands } from "./extras/commandText";

export interface ExtraDeps {
  activeProjectPorts: Map<string, number[]>;
  openProject: (projectPath: string) => OpenProjectResult;
  startAllPinned: () => { started: number; needReview: number };
  applyLoginItem: (enabled: boolean) => void;
  getInstallFailure: (projectId: string) => InstallFailure | null;
  /** true while the registered project at this folder has running services */
  isRunningByPath?: (projectPath: string) => boolean;
}

/** IPC for: git clone, .env editor, custom commands, port inspector, tunnels, zip export, settings, start-all-pinned. */
export function registerExtraIpc(deps: ExtraDeps): void {
  ipcMain.handle("project:clone", async (_e, url: string) => {
    try {
      return deps.openProject(await cloneRepo(url));
    } catch (err) {
      return { error: (err as Error).message };
    }
  });

  ipcMain.handle("project:startPinned", () => deps.startAllPinned());

  ipcMain.handle("project:exportZip", async (_e, projectPath: string) => {
    projectPath = assertRegisteredProject(projectPath);
    const result = await dialog.showSaveDialog({
      defaultPath: `${path.basename(projectPath)}.zip`,
      filters: [{ name: "ZIP", extensions: ["zip"] }],
    });
    if (result.canceled || !result.filePath) return { saved: false };
    try {
      const { files } = exportProjectZip(projectPath, result.filePath);
      return { saved: true, path: result.filePath, files };
    } catch (err) {
      return { saved: false, error: (err as Error).message };
    }
  });

  ipcMain.handle("env:targets", (_e, projectPath: string) => listEnvTargets(assertRegisteredProject(projectPath)));
  ipcMain.handle("env:read", (_e, a: { projectPath: string; dir: string }) => readEnv(assertRegisteredProject(a.projectPath), a.dir));
  ipcMain.handle("env:write", (_e, a: { projectPath: string; dir: string; content: string }) => {
    try {
      const root = assertRegisteredProject(a.projectPath);
      writeEnv(root, a.dir, a.content);
      // Services only read env files when they start: a running project should be restarted to pick the change up.
      return { saved: true, restartRecommended: deps.isRunningByPath?.(root) ?? false };
    } catch (err) {
      return { saved: false, error: (err as Error).message };
    }
  });

  ipcMain.handle("commands:get", (_e, projectPath: string) => {
    const c = readProjectConfig(assertRegisteredProject(projectPath));
    if (!c) return null;
    return { startText: formatCommands(c.startCommands), installText: formatCommands(c.installSteps), ports: c.ports.join(", ") };
  });
  ipcMain.handle(
    "commands:save",
    (_e, a: { projectPath: string; startText: string; installText: string; ports: string }): ProjectConfig | { error: string } => {
      const projectPath = assertRegisteredProject(a.projectPath);
      const c = readProjectConfig(projectPath);
      if (!c) return { error: "Project config not found." };
      const startCommands = parseCommands(a.startText, c.startCommands, "start");
      if (startCommands.length === 0) return { error: "Add at least one start command." };
      const ports = a.ports
        .split(/[,\s]+/)
        .filter(Boolean)
        .map(Number);
      if (ports.some((p) => !Number.isInteger(p) || p < 1 || p > 65535)) return { error: "Ports must be numbers between 1 and 65535." };
      const next: ProjectConfig = { ...c, startCommands, installSteps: parseCommands(a.installText, c.installSteps, "install"), ports };
      writeProjectConfig(projectPath, next);
      // Not auto-approved: edited commands are re-reviewed in the native dialog on the next Start.
      return next;
    }
  );

  // The renderer can only ask for the review dialog; approval happens in the main process after a native confirmation.
  ipcMain.handle("project:trust", async (_e, projectId: string) => {
    const entry = listRegisteredProjects().find((p) => p.projectId === projectId);
    if (!entry) return { trusted: false };
    const win = BrowserWindow.getFocusedWindow();
    const show = (o: Parameters<typeof dialog.showMessageBox>[0]) => (win ? dialog.showMessageBox(win, o) : dialog.showMessageBox(o));
    return reviewAndApprove(entry.projectPath, show);
  });

  ipcMain.handle("install:lastFailure", (_e, projectId: unknown) => (typeof projectId === "string" ? deps.getInstallFailure(projectId) : null));

  ipcMain.handle("python:compat", (_e, projectPath: unknown) => {
    const root = assertRegisteredProject(projectPath);
    const cfg = readProjectConfig(root);
    const dirs = new Set<string>([root]);
    for (const c of [...(cfg?.installSteps ?? []), ...(cfg?.startCommands ?? [])]) {
      try {
        dirs.add(resolveInsideProject(root, c.cwd ?? "."));
      } catch {
        /* a working folder outside the project is refused elsewhere; just skip it here */
      }
    }
    return [...dirs].map((d) => buildPythonCompatReport(d)).filter((r) => r !== null).map((r) => ({ ...r!, dir: path.relative(root, r!.dir) || "." }));
  });

  ipcMain.handle("ports:inspect", (_e, ports: unknown) => {
    if (!Array.isArray(ports) || ports.length > 20 || !ports.every((p) => Number.isInteger(p) && p >= 1 && p <= 65535)) {
      throw new Error("Invalid port list.");
    }
    return inspectPorts(ports as number[]);
  });
  ipcMain.handle("ports:kill", (_e, pid: number) => killPid(pid));

  // The port is never taken from the renderer: only a RUNNING service of a registered project can be shared, and only after a native confirmation.
  ipcMain.handle("tunnel:start", async (_e, a: { projectId: string }) => {
    const entry = listRegisteredProjects().find((p) => p.projectId === a?.projectId);
    if (!entry) return { error: "Unknown project." };
    const port = deps.activeProjectPorts.get(entry.projectId)?.[0];
    if (port == null || !deps.isRunningByPath?.(entry.projectPath)) return { error: "Start the project first: only a running service can be shared." };
    const win = BrowserWindow.getFocusedWindow();
    const show = (o: Parameters<typeof dialog.showMessageBox>[0]) => (win ? dialog.showMessageBox(win, o) : dialog.showMessageBox(o));
    if (!(await confirmTunnel(show, { projectName: entry.projectName, port, tool: tunnelTool() }))) return { error: "cancelled" };
    return startTunnel(entry.projectId, port);
  });
  ipcMain.handle("tunnel:stop", (_e, projectId: unknown) => {
    if (typeof projectId !== "string") return { stopped: false };
    stopTunnel(projectId);
    return { stopped: true };
  });
  ipcMain.handle("tunnel:get", (_e, projectId: unknown) => (typeof projectId === "string" ? getTunnelUrl(projectId) : null));

  ipcMain.handle("settings:get", () => getSettings());
  ipcMain.handle("settings:set", (_e, patch: Partial<AppSettings>) => {
    const next = updateSettings(patch);
    deps.applyLoginItem(next.launchAtLogin);
    return next;
  });
}
