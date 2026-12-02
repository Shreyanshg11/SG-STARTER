import { app, ipcMain } from "electron";
import type { PortAssignment } from "../shared/types";
import { buildAboutInfo } from "./about";
import { globalConfigDir } from "./config/paths";
import { readProjectConfig } from "./config/projectConfig";
import { listRegisteredProjects } from "./config/projectRegistry";
import { inspectPorts } from "./extras/portInspector";
import { listEnvTargets, readEnv } from "./extras/envFile";
import { allocatePorts } from "./ports/allocator";
import { buildPortsOverview } from "./ports/portsOverview";
import { isPortAvailable } from "./ports/portManager";
import type { ProcessManager } from "./process/processManager";
import { readProcessTable } from "./process/processTable";
import { buildRunningOverview } from "./process/runningOverview";
import { resolveServiceTarget } from "./process/serviceTarget";
import { validateConfigShape } from "./security/startGate";
import { getTrust } from "./security/trust";
import { getPendingInstallSteps } from "./setup/installer";
import { buildSetupPlan } from "./setup/setupPlan";
import { checkRelevantTools } from "./setup/systemChecks";
import { ownerOf } from "./ipcServices";

/** Read-only views: setup plan, running processes, port overview, about. None of them starts, stops or writes anything. */
export function registerViewIpc(d: { processManager: ProcessManager; assignments: Map<string, PortAssignment[]> }): void {
  ipcMain.handle("project:setupPlan", async (_e, a: { projectId: string; projectPath: string }) => {
    const { config } = resolveServiceTarget(a?.projectId, a?.projectPath);
    return buildSetupPlan(config, {
      checkTools: (cmds) => checkRelevantTools(cmds),
      pendingSteps: (c) => getPendingInstallSteps(c.projectPath, c.installSteps),
      trust: (c) => { const t = getTrust(c); return { state: t.state, installScripts: t.installScripts }; },
      allocate: async (c) => {
        const live = (d.assignments.get(c.projectId) ?? []).filter((x) => d.processManager.hasLiveService(c.projectId, x.serviceId));
        const idle = c.startCommands.filter((s) => !d.processManager.hasLiveService(c.projectId, s.id));
        const fresh = await allocatePorts(idle.map((s) => ({ serviceId: s.id, desired: c.ports[c.startCommands.indexOf(s)] ?? null })), { isAvailable: isPortAvailable, ownerOf, reserved: live.map((x) => x.actual).filter((p): p is number => p != null) });
        return [...live, ...fresh];
      },
      envTargets: (c) => listEnvTargets(c.projectPath).slice(0, 6).map((dir) => { const r = readEnv(c.projectPath, dir); return { dir, exists: r.exists, missingKeys: r.missingKeys, hasExample: r.hasExample }; }),
    });
  });

  ipcMain.handle("processes:overview", () =>
    buildRunningOverview(listRegisteredProjects(), (id) => d.processManager.getServices(id), d.assignments, readProcessTable())
  );

  ipcMain.handle("ports:overview", () => {
    const items = listRegisteredProjects().flatMap((p) => {
      const cfg = readProjectConfig(p.projectPath);
      return cfg && !validateConfigShape(cfg) ? [{ projectId: p.projectId, projectName: p.projectName, commands: cfg.startCommands, ports: cfg.ports }] : [];
    });
    return buildPortsOverview(items, d.assignments, (id, s) => d.processManager.hasLiveService(id, s), inspectPorts);
  });

  ipcMain.handle("about:info", () =>
    buildAboutInfo({ version: app.getVersion(), electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node, platform: process.platform, arch: process.arch, dataDir: globalConfigDir() })
  );
}
