import { BrowserWindow, dialog, ipcMain, shell } from "electron";
import { parseExternalUrl } from "./security/urlPolicy";
import * as path from "node:path";
import type { OrphanProcess, PortAssignment, ProcessStatus, ProjectConfig, ServicesOverview } from "../shared/types";
import { globalConfigDir } from "./config/paths";
import { allocatePorts } from "./ports/allocator";
import { planEnvSync } from "./ports/envSync";
import { applyEnvSync } from "./ports/envSyncApply";
import { isPortAvailable, waitForPortsFree } from "./ports/portManager";
import { inspectPorts } from "./extras/portInspector";
import { findOrphans, stopOrphans, toOrphanInfo } from "./process/orphans";
import type { ProcessManager } from "./process/processManager";
import type { ProcessRegistry } from "./process/processRegistry";
import { readProcessTable } from "./process/processTable";
import { buildServicesOverview } from "./process/serviceOverview";
import { resolveServiceTarget } from "./process/serviceTarget";
import { killProcessTree } from "./process/processTree";

type StartResult = { status: ProcessStatus; error?: string; needsTrust?: { commands: string[] } };

export interface ServiceDeps {
  processManager: ProcessManager;
  registry: ProcessRegistry;
  assignments: Map<string, PortAssignment[]>;
  startProject(projectId: string, projectPath: string, opts?: { only?: string[] }): Promise<StartResult>;
  clearRestartState(projectId: string): void;
}

export const ownerOf = async (port: number) => {
  const [u] = await inspectPorts([port]);
  return u?.inUse ? { pid: u.pid, name: u.name } : null;
};

/** What each service would get if started now (or what it has while running), without launching anything. */
async function currentAssignments(d: ServiceDeps, config: ProjectConfig): Promise<PortAssignment[]> {
  const stored = d.assignments.get(config.projectId) ?? [];
  const live = stored.filter((a) => d.processManager.hasLiveService(config.projectId, a.serviceId));
  const idle = config.startCommands.filter((c) => !d.processManager.hasLiveService(config.projectId, c.id));
  const preview = await allocatePorts(idle.map((c) => ({ serviceId: c.id, desired: config.ports[config.startCommands.indexOf(c)] ?? null })), {
    isAvailable: isPortAvailable, ownerOf, reserved: live.map((a) => a.actual).filter((p): p is number => p != null),
  });
  const all = [...live, ...preview];
  return config.startCommands.map((c) => all.find((a) => a.serviceId === c.id)!).filter(Boolean);
}

export function registerServiceIpc(d: ServiceDeps): void {
  const pm = d.processManager;

  ipcMain.handle("services:get", async (_e, a: { projectId: string; projectPath: string }): Promise<ServicesOverview> => {
    const { config } = resolveServiceTarget(a?.projectId, a?.projectPath);
    const assignments = await currentAssignments(d, config);
    return buildServicesOverview({ config, processes: pm.getServices(config.projectId), assignments, table: readProcessTable(), envPlan: planEnvSync(config, assignments) });
  });

  /** Opens a service's URL. The port comes from SG Starter's own assignments, never from the renderer. */
  ipcMain.handle("service:openUrl", async (_e, a: { projectId: string; projectPath: string; commandId: string }) => {
    resolveServiceTarget(a?.projectId, a?.projectPath, a?.commandId);
    const port = d.assignments.get(a.projectId)?.find((x) => x.serviceId === a.commandId)?.actual;
    if (port == null || !pm.hasLiveService(a.projectId, a.commandId)) return { opened: false };
    const target = parseExternalUrl(`http://localhost:${port}`);
    if (!target.ok) return { opened: false };
    await shell.openExternal(target.url);
    return { opened: true };
  });

  ipcMain.handle("service:start", (_e, a: { projectId: string; projectPath: string; commandId: string }) => {
    const t = resolveServiceTarget(a?.projectId, a?.projectPath, a?.commandId);
    d.clearRestartState(a.projectId);
    return d.startProject(a.projectId, t.projectPath, { only: [a.commandId] }); // same trust gate as a full start
  });

  ipcMain.handle("service:stop", (_e, a: { projectId: string; projectPath: string; commandId: string }) => {
    resolveServiceTarget(a?.projectId, a?.projectPath, a?.commandId);
    d.clearRestartState(a.projectId);
    return { stopped: pm.stopService(a.projectId, a.commandId) };
  });

  ipcMain.handle("service:restart", async (_e, a: { projectId: string; projectPath: string; commandId: string }) => {
    const t = resolveServiceTarget(a?.projectId, a?.projectPath, a?.commandId);
    d.clearRestartState(a.projectId);
    const old = d.assignments.get(a.projectId)?.find((x) => x.serviceId === a.commandId)?.actual;
    pm.stopService(a.projectId, a.commandId);
    if (old != null) await waitForPortsFree([old]);
    return d.startProject(a.projectId, t.projectPath, { only: [a.commandId] });
  });

  ipcMain.handle("project:restart", async (_e, a: { projectId: string; projectPath: string }) => {
    const t = resolveServiceTarget(a?.projectId, a?.projectPath);
    d.clearRestartState(a.projectId);
    const ports = (d.assignments.get(a.projectId) ?? []).map((x) => x.actual).filter((p): p is number => p != null);
    pm.stop(a.projectId);
    if (ports.length) await waitForPortsFree(ports);
    return d.startProject(a.projectId, t.projectPath);
  });

  /** Persisting an env sync: main recomputes the plan, so the renderer can only pick an item, never choose what is written. */
  ipcMain.handle("env:applySync", async (_e, a: { projectId: string; projectPath: string; serviceId: string; variable: string }) => {
    const { config, projectPath } = resolveServiceTarget(a?.projectId, a?.projectPath, a?.serviceId);
    const plan = planEnvSync(config, await currentAssignments(d, config));
    const item = plan.items.find((i) => i.serviceId === a.serviceId && i.variable === a.variable);
    if (!item) return { applied: false, reason: "Nothing to sync for that variable right now." };
    const win = BrowserWindow.getFocusedWindow();
    const show = (o: Parameters<typeof dialog.showMessageBox>[0]) => (win ? dialog.showMessageBox(win, o) : dialog.showMessageBox(o));
    const r = await applyEnvSync(projectPath, item, show, path.join(globalConfigDir(), "env-backups"));
    return { ...r, restartRecommended: r.applied && pm.isRunning(a.projectId) };
  });

  const exclude = () => new Set(pm.allPids());
  ipcMain.handle("orphans:list", (): OrphanProcess[] => findOrphans(d.registry, undefined, exclude()).map(toOrphanInfo));
  ipcMain.handle("orphans:stop", () => ({ stopped: stopOrphans(d.registry, (pid) => killProcessTree(pid, "SIGKILL"), undefined, exclude()).length }));
}
