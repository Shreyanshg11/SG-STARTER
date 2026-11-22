import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, nativeImage, session, shell, Tray } from "electron";
import * as fs from "node:fs";
import * as path from "node:path";
import { runDetection } from "./detection/engine";
import { buildProjectContext } from "./detection/contextBuilder";
import { ProcessManager } from "./process/processManager";
import { Installer, getPendingInstallSteps } from "./setup/installer";
import { checkRelevantTools } from "./setup/systemChecks";
import { coversFolder, findOverlap } from "./config/overlap";
import type { OpenProjectResult } from "./../preload/preload";
import { checkForUpdates } from "./setup/updateChecker";
import { planLaunch } from "./ports/launchPlan";
import { registerViewIpc } from "./ipcViews";
import { confirmAddPath } from "./extras/addConfirm";
import { isAppNavigation, parseExternalUrl } from "./security/urlPolicy";
import { isPortAvailable } from "./ports/portManager";
import { ProcessRegistry } from "./process/processRegistry";
import { findOrphans } from "./process/orphans";
import { ownerOf, registerServiceIpc } from "./ipcServices";
import { globalConfigDir } from "./config/paths";
import type { PortAssignment } from "../shared/types";
import { buildHealthSnapshot } from "./health/projectHealth";
import { openInEditor, openTerminal, getRepoUrl } from "./actions/quickActions";
import { loadOrCreateProjectConfig, readProjectConfig, writeProjectConfig } from "./config/projectConfig";
import {
  listRegisteredProjects,
  recordRun,
  removeRegistryEntry,
  setPinned,
  upsertRegistryEntry,
  sanitizeEntryForDisplay,
} from "./config/projectRegistry";
import { appendLog, readLog } from "./logs/logService";
import { extractProjectZip, isZipPath } from "./archive/zipProject";
import { registerExtraIpc } from "./ipcExtras";
import { assertRegisteredProject, normalizeProjectKey } from "./security/pathGuard";
import { gateProjectStart, startablePinned, validateConfigShape } from "./security/startGate";
import { applyInstallPolicy } from "./security/installPolicy";
import { registerOpenedProject } from "./config/identity";
import { findEnvironments } from "./security/environments";
import { rebaselineManifests, recordKnownEnvironments } from "./security/trust";
import { getSettings } from "./config/settings";
import { TRAY_ICON_DATA_URL } from "./trayIcon";
import { canCheckUpdates, runGuardedUpdate } from "./setup/updateAccess";
import { pickRendererSource } from "./rendererSource";
import { stopAllTunnels } from "./extras/tunnelManager";
import { needsGpuFlagRelaunch, buildRelaunchArgs } from "./gpuFlags";
import type { LogEvent, ProcessStatus } from "../shared/types";

// Some Windows setups (VMs, remote sessions, certain GPU driver/sandbox
// configs) can't launch Chromium's separate GPU process at all, which
// otherwise crashes the whole app on startup ("GPU process launch failed...
// GPU process isn't usable. Goodbye."). Setting the fix via
// app.commandLine.appendSwitch() was tried and confirmed NOT sufficient on
// the machine this was debugged on — the flags only worked when passed as
// real command-line arguments to electron.exe itself. So instead: if this
// process wasn't launched with the required flags, relaunch it as a new
// process that has them, then exit. This must happen before anything else,
// including app.whenReady().
if (needsGpuFlagRelaunch(process.argv)) {
  app.relaunch({ args: buildRelaunchArgs(process.argv) });
  app.exit(0);
}

const rendererSource = pickRendererSource({ isPackaged: app.isPackaged, env: process.env, mainDir: __dirname });
const processRegistry = new ProcessRegistry(path.join(globalConfigDir(), "running.json"));
const processManager = new ProcessManager(processRegistry);
/** projectId -> the ports each service was really given at its last launch. */
const serviceAssignments = new Map<string, PortAssignment[]>();
const installer = new Installer();

/** projectId -> projectPath, populated whenever a project is opened or started. Needed because LogEvent only carries projectId, but persisting logs requires knowing the project's folder. */
const activeProjectPaths = new Map<string, string>();

/** projectId -> the actual ports currently in use, which may differ from config.ports if a conflict caused a reassignment. Used by "Open in Browser" so it opens the right URL. */
const activeProjectPorts = new Map<string, number[]>();

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
/** True when launched by the login item (--hidden): start minimized to tray if "close to tray" is on. */
const startHidden = process.argv.includes("--hidden");
/** projectId -> auto-restart attempts since the user last started/stopped it by hand. */
const restartAttempts = new Map<string, number>();
const restartPending = new Set<string>();

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    title: "SG Starter",
    backgroundColor: "#111318",
    show: !(startHidden && getSettings().closeToTray),
    webPreferences: {
      preload: path.join(__dirname, "../preload/preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
    },
  });

  win.on("close", (event) => {
    if (!quitting && getSettings().closeToTray) {
      event.preventDefault();
      win.hide();
    }
  });
  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
  });
  mainWindow = win;

  // The window may only ever show the app itself. Links go to the system browser (validated), nothing else navigates or opens.
  const appPage = rendererSource.kind === "dev" ? { devOrigin: new URL(rendererSource.url).origin } : { indexFileUrl: rendererSource.url };
  win.webContents.setWindowOpenHandler(({ url }) => {
    const r = parseExternalUrl(url);
    if (r.ok) void shell.openExternal(r.url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (isAppNavigation(url, appPage)) return;
    event.preventDefault();
    const r = parseExternalUrl(url);
    if (r.ok) void shell.openExternal(r.url);
  });
  win.webContents.on("will-attach-webview", (event) => event.preventDefault());

  // A window that cannot load its page must say why instead of staying blank.
  win.webContents.on("did-fail-load", (_e, code, description, url, isMainFrame) => {
    if (!isMainFrame || code === -3) return; // -3 = aborted (a navigation we cancelled ourselves)
    const hint = rendererSource.kind === "dev" ? "The Vite dev server is not running on " + rendererSource.url + " (run `npm run dev`, or start without SG_STARTER_DEV)." : "Run `npm run build` first.";
    dialog.showErrorBox("SG Starter could not load its window", `${description} (${code}) while loading ${url}\n${hint}`);
  });
  win.webContents.on("render-process-gone", (_e, details) => {
    dialog.showErrorBox("SG Starter window stopped", `The window process ended (${details.reason}). Restart SG Starter.`);
  });
  if (rendererSource.kind === "dev") {
    win.loadURL(rendererSource.url);
    win.webContents.openDevTools({ mode: "detach" });
  } else {
    win.loadFile(rendererSource.path);
  }

  return win;
}

/** Wires an event source's log/status events to: (1) disk persistence, (2) every open renderer window. Used for both ProcessManager (dev servers) and Installer (setup steps) so the renderer's log tail and status badge work identically for both. */
function wireEmitterEvents(source: ProcessManager | Installer): void {
  source.on("log", (log: LogEvent) => {
    const projectPath = activeProjectPaths.get(log.projectId);
    if (projectPath) appendLog(projectPath, log);
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send("process:log", log);
  });
  source.on("status", (projectId: string, status: ProcessStatus) => {
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send("process:status", { projectId, status });
  });
}

/**
 * Runs detection (if needed) and loads-or-creates the persisted project config,
 * registering it in the global registry. Shared by both "add a new project"
 * (via folder picker) and "open an already-registered project" (from a card).
 */
function openProject(projectPath: string): OpenProjectResult {
  // Never register the same code twice: a folder that one registered project already runs opens that project.
  const overlap = findOverlap(projectPath, listRegisteredProjects());
  if (overlap.inside) {
    const parentRaw = readProjectConfig(overlap.inside.projectPath);
    if (parentRaw && !validateConfigShape(parentRaw)) {
      const parent = { ...parentRaw, projectPath: overlap.inside.projectPath };
      if (coversFolder(parent, projectPath)) {
        activeProjectPaths.set(parent.projectId, parent.projectPath);
        return { detected: true, config: parent, isFirstRun: false, notice: `"${path.basename(projectPath)}" is already part of "${parent.projectName}". Opened that project instead; no duplicate was registered.` };
      }
    }
  }
  const notice = overlap.contains.length
    ? `${overlap.contains.length} registered project(s) already live inside this folder (${overlap.contains.map((p) => p.projectName).join(", ")}). They were left as they are.`
    : undefined;

  // The config file is untrusted input: always use the folder the user actually picked, never a path stored inside the file.
  const rawConfig = readProjectConfig(projectPath);

  if (rawConfig && !validateConfigShape(rawConfig)) {
    // Identity is reconciled with the registry (copied folders get a new id).
    const { config: existingConfig } = registerOpenedProject(projectPath, rawConfig);
    activeProjectPaths.set(existingConfig.projectId, existingConfig.projectPath);
    return { detected: true, config: existingConfig, isFirstRun: false, notice };
  }

  const outcome = runDetection(projectPath);
  if (!outcome.result) {
    const candidates = (outcome.services ?? []).map((s) => ({ path: path.join(projectPath, ...s.subfolder.split("/")), displayName: `${s.subfolder} (${s.result.displayName})` }));
    return { detected: false, projectPath, ...(candidates.length ? { candidates } : {}), ...(notice ? { notice } : {}) };
  }

  const ctx = buildProjectContext(projectPath);
  const { config, isFirstRun } = loadOrCreateProjectConfig(projectPath, outcome.result, ctx);
  activeProjectPaths.set(config.projectId, config.projectPath);
  upsertRegistryEntry({
    projectId: config.projectId,
    projectPath: config.projectPath,
    projectName: config.projectName,
    frameworkId: config.frameworkId,
    displayName: config.displayName,
    pinned: config.pinned,
    lastRunAt: config.lastRunAt,
    createdAt: config.createdAt,
  });
  return { detected: true, config, isFirstRun, notice };
}

/**
 * The full "press Start" flow: verify required tools are present, install
 * whatever hasn't been installed yet, then launch the dev server(s). All of
 * it happens behind one call — this is what makes first-run setup and
 * every-run start feel like the same single click from the UI's side.
 */
async function startProject(
  projectId: string,
  projectPath: string,
  opts: { only?: string[] } = {}
): Promise<{ status: ProcessStatus; error?: string; needsTrust?: { commands: string[] } }> {
  const stored = readProjectConfig(projectPath);
  if (!stored) {
    return { status: "error", error: "No project configuration found — try re-adding this project." };
  }
  const shapeError = validateConfigShape(stored);
  if (shapeError) return { status: "error", error: shapeError };
  const config = { ...stored, projectPath };
  const log = (chunk: string) =>
    installer.emit("log", { projectId, commandId: "system", stream: "system", chunk, timestamp: new Date().toISOString() });

  // Commands that came from the project folder must be reviewed and approved by the user before they run.
  const gate = gateProjectStart(config);
  if (!gate.allowed) {
    if ("invalid" in gate) {
      log(gate.invalid);
      return { status: "error", error: gate.invalid };
    }
    log("Not started: this project has not been approved yet. Open it and press Start to review what will run.");
    return { status: "stopped", needsTrust: { commands: gate.review.commands } };
  }

  activeProjectPaths.set(config.projectId, config.projectPath);

  installer.clearFailure(projectId);
  const toolChecks = checkRelevantTools([...config.installSteps, ...config.startCommands].map((s) => s.command));
  const missing = toolChecks.filter((t) => !t.installed);
  if (missing.length > 0) {
    const message = `Missing required tool(s): ${missing.map((t) => t.tool).join(", ")}`;
    installer.emit("log", { projectId, commandId: "system", stream: "system", chunk: message, timestamp: new Date().toISOString() });
    for (const t of missing) if (t.hint) installer.emit("log", { projectId, commandId: "system", stream: "system", chunk: `Hint: ${t.tool}: ${t.hint}`, timestamp: new Date().toISOString() });
    installer.emit("status", projectId, "error");
    return { status: "error", error: message };
  }

  const pendingSteps: typeof config.installSteps = [];
  for (const step of getPendingInstallSteps(projectPath, config.installSteps)) {
    const policy = applyInstallPolicy(step, gate.installScripts);
    if ("blocked" in policy) {
      log(policy.blocked);
      return { status: "stopped", needsTrust: { commands: [policy.blocked] } };
    }
    pendingSteps.push(policy.step);
  }
  if (pendingSteps.length > 0) {
    if (!gate.installScripts) log("Dependency install scripts are disabled for this project (approved without install scripts).");
    const envsBefore = new Set(findEnvironments(config).map((e) => e.path));
    const success = await installer.runInstallSteps(projectId, projectPath, pendingSteps, { restricted: !gate.installScripts });
    // The approved install may have created/updated lockfiles and created node_modules/.venv: those are ours.
    rebaselineManifests(config);
    recordKnownEnvironments(config, findEnvironments(config).map((e) => e.path).filter((p) => !envsBefore.has(p)));
    if (!success) {
      return { status: "error", error: "Setup failed — see logs for details." };
    }
  }

  // Only launch what is not already running: re-planning ports for a live service would hand out bogus alternatives.
  const wanted = config.startCommands.filter((c) => !opts.only || opts.only.includes(c.id));
  const toStart = wanted.filter((c) => !processManager.hasLiveService(projectId, c.id));
  if (toStart.length === 0) return { status: processManager.getStatus(projectId) };

  const live = (serviceAssignments.get(projectId) ?? []).filter((a) => processManager.hasLiveService(projectId, a.serviceId));
  const plan = await planLaunch(config, toStart, live, { isAvailable: isPortAvailable, ownerOf });
  serviceAssignments.set(projectId, plan.assignments);
  const { assignments, commands } = plan;
  for (const m of plan.messages) log(m);

  activeProjectPorts.set(config.projectId, config.startCommands.map((c, i) => assignments.find((a) => a.serviceId === c.id)?.actual ?? config.ports[i]).filter((p): p is number => p != null));

  try {
    processManager.start(config.projectId, config.projectPath, commands);
  } catch (err) {
    const message = (err as Error).message;
    installer.emit("log", { projectId, commandId: "system", stream: "system", chunk: message, timestamp: new Date().toISOString() });
    return { status: "error", error: message };
  }
  recordRun(config.projectId);
  writeProjectConfig(config.projectPath, { ...config, lastRunAt: new Date().toISOString() });
  return { status: processManager.getStatus(config.projectId) };
}

function registerIpcHandlers(): void {
  // Opens the native folder picker, then runs the full open-project flow below.
  ipcMain.handle("project:add", async () => {
    const result = await dialog.showOpenDialog({
      properties: ["openDirectory"],
      title: "Select a project folder",
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return openProject(result.filePaths[0]);
  });

  // Zip support: pick a .zip (or pass a dropped path) — it is extracted once into ~/.sgstarter/extracted and opened like a folder.
  ipcMain.handle("project:addZip", async () => {
    const result = await dialog.showOpenDialog({
      properties: ["openFile"],
      filters: [{ name: "Project ZIP", extensions: ["zip"] }],
      title: "Select a project .zip",
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return openProject(extractProjectZip(result.filePaths[0]));
  });

  // Drag & drop: accepts a .zip file or a folder path.
  ipcMain.handle("project:addFromPath", async (_event, droppedPath: unknown) => {
    if (typeof droppedPath !== "string" || droppedPath.includes("\0") || !path.isAbsolute(droppedPath)) throw new Error("Invalid path.");
    const isZip = isZipPath(droppedPath) && fs.existsSync(droppedPath) && fs.statSync(droppedPath).isFile();
    const isDir = !isZip && fs.existsSync(droppedPath) && fs.statSync(droppedPath).isDirectory();
    if (!isZip && !isDir) return { detected: false as const, projectPath: droppedPath };
    const win = BrowserWindow.getFocusedWindow();
    const show = (o: Parameters<typeof dialog.showMessageBox>[0]) => (win ? dialog.showMessageBox(win, o) : dialog.showMessageBox(o));
    if (!(await confirmAddPath(show, droppedPath, isZip ? "zip" : "folder"))) return { detected: false as const, projectPath: droppedPath, notice: "Cancelled." };
    return openProject(isZip ? extractProjectZip(droppedPath) : droppedPath);
  });

  // Re-opens an already-registered project (e.g. clicking a dashboard card) without a dialog.
  ipcMain.handle("project:open", async (_event, projectPath: string) => {
    projectPath = assertRegisteredProject(projectPath);
    return openProject(projectPath);
  });

  ipcMain.handle("registry:list", async () => {
    return listRegisteredProjects().map(sanitizeEntryForDisplay).map((p) => {
      try {
        const cfg = readProjectConfig(p.projectPath);
        if (!cfg || validateConfigShape(cfg)) return p;
        const gate = gateProjectStart({ ...cfg, projectPath: p.projectPath });
        return { ...p, trust: gate.allowed ? ("trusted" as const) : "state" in gate ? gate.state : ("review" as const) };
      } catch {
        return p;
      }
    });
  });

  ipcMain.handle("registry:togglePin", async (_event, projectId: string, pinned: boolean) => {
    const entry = setPinned(projectId, pinned);
    // Keep the per-project config file's `pinned` field consistent with the registry.
    if (entry) {
      const config = readProjectConfig(entry.projectPath);
      if (config) writeProjectConfig(entry.projectPath, { ...config, pinned });
    }
    return entry;
  });

  ipcMain.handle("registry:remove", async (_event, projectId: string) => {
    removeRegistryEntry(projectId);
    return { removed: true };
  });

  ipcMain.handle("project:start", async (_event, args: { projectId: string; projectPath: string }) => {
    const projectPath = assertRegisteredProject(args.projectPath);
    const entry = listRegisteredProjects().find((p) => p.projectId === args.projectId);
    if (!entry || normalizeProjectKey(entry.projectPath) !== normalizeProjectKey(projectPath)) throw new Error("Unknown project.");
    restartAttempts.delete(args.projectId);
    return startProject(args.projectId, projectPath);
  });

  ipcMain.handle("project:stop", async (_event, projectId: string) => {
    restartAttempts.delete(projectId);
    processManager.stop(projectId);
    return { status: processManager.getStatus(projectId) };
  });

  ipcMain.handle("project:status", async (_event, projectId: string) => {
    return { status: processManager.getStatus(projectId) };
  });

  ipcMain.handle(
    "logs:read",
    async (_event, args: { projectPath: string; bucket: string; search?: string; limit?: number }) => {
      return readLog(assertRegisteredProject(args?.projectPath), args.bucket, { search: args.search, limit: args.limit });
    }
  );

  ipcMain.handle("logs:download", async (_event, args: { projectPath: string; bucket: string }) => {
    args = { ...args, projectPath: assertRegisteredProject(args.projectPath) };
    const lines = readLog(args.projectPath, args.bucket);
    const result = await dialog.showSaveDialog({ defaultPath: `${args.bucket}.log` });
    if (result.canceled || !result.filePath) return { saved: false };
    fs.writeFileSync(result.filePath, lines.join("\n"), "utf-8");
    return { saved: true, path: result.filePath };
  });

  // --- Phase 7: Project Health ---
  ipcMain.handle("project:health", async (_event, projectPath: string) => {
    projectPath = assertRegisteredProject(projectPath);
    const config = readProjectConfig(projectPath);
    if (!config) return null;
    return buildHealthSnapshot(config, processManager);
  });

  // --- Phase 8: Quick Actions ---
  ipcMain.handle("actions:openFolder", async (_event, projectPath: string) => {
    projectPath = assertRegisteredProject(projectPath);
    const error = await shell.openPath(projectPath);
    return error ? { opened: false, error } : { opened: true };
  });

  // Opens the URL of a RUNNING service of a registered project, from SG Starter's own port record: never a port the page names.
  ipcMain.handle("actions:openBrowser", async (_event, args: { projectId: string }) => {
    const entry = listRegisteredProjects().find((p) => p.projectId === args?.projectId);
    const port = entry ? activeProjectPorts.get(entry.projectId)?.[0] : undefined;
    if (!entry || port == null || !processManager.isRunning(entry.projectId)) return { opened: false, error: "Start the project first." };
    const target = parseExternalUrl(`http://localhost:${port}`);
    if (!target.ok) return { opened: false, error: target.reason };
    await shell.openExternal(target.url);
    return { opened: true };
  });

  ipcMain.handle("actions:openEditor", async (_event, args: { editor: "code" | "cursor"; projectPath: string }) => {
    if (args.editor !== "code" && args.editor !== "cursor") throw new Error("Unsupported editor.");
    return openInEditor(args.editor, assertRegisteredProject(args.projectPath));
  });

  ipcMain.handle("actions:openTerminal", async (_event, projectPath: string) => {
    projectPath = assertRegisteredProject(projectPath);
    return openTerminal(projectPath);
  });

  ipcMain.handle("actions:openGitHub", async (_event, projectPath: string) => {
    projectPath = assertRegisteredProject(projectPath);
    const url = getRepoUrl(projectPath);
    if (!url) return { opened: false, error: "No git remote found for this project." };
    const target = parseExternalUrl(url);
    if (!target.ok || !target.url.startsWith("https:")) return { opened: false, error: target.ok ? "Only https links are opened." : target.reason };
    await shell.openExternal(target.url);
    return { opened: true };
  });

  // --- Phase 9: Auto-Update checks ---
  ipcMain.handle("project:checkUpdates", async (_event, projectPath: string) => {
    const config = canCheckUpdates(projectPath); // runs npm / the project's own pip, so approved projects only
    return config ? checkForUpdates(config) : { npm: [], pip: [] };
  });

  ipcMain.handle(
    "project:runUpdate",
    // Same trust gate as Start: registered folder, matching id, approved project; restricted unless install scripts were approved.
    async (_event, args: unknown) => runGuardedUpdate(installer, args)
  );
}

function showWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) createMainWindow();
  mainWindow?.show();
  mainWindow?.focus();
}

/** Starts pinned projects that are already approved; the rest are counted so the UI can say they need a review. */
function startAllPinned(): { started: number; needReview: number } {
  const { startable, needReview } = startablePinned(listRegisteredProjects());
  for (const p of startable) void startProject(p.projectId, p.projectPath).catch(() => undefined);
  return { started: startable.length, needReview: needReview.length };
}

function applyLoginItem(enabled: boolean): void {
  if (!app.isPackaged) return;
  app.setLoginItemSettings({ openAtLogin: enabled, args: enabled ? ["--hidden"] : [] });
}

function buildTray(): void {
  tray = new Tray(nativeImage.createFromDataURL(TRAY_ICON_DATA_URL));
  tray.setToolTip("SG Starter");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Open SG Starter", click: showWindow },
      { label: "Start pinned projects", click: () => void startAllPinned() },
      { type: "separator" },
      {
        label: "Quit",
        click: () => {
          quitting = true;
          app.quit();
        },
      },
    ])
  );
  tray.on("click", showWindow);
}

/** Desktop notification + optional auto-restart (max 3 tries) when a project crashes. */
function watchForCrashes(): void {
  processManager.on("status", (projectId, status) => {
    if (status !== "error") return;
    const settings = getSettings();
    const name = listRegisteredProjects().find((p) => p.projectId === projectId)?.projectName ?? "A project";
    if (settings.notifications && Notification.isSupported()) {
      new Notification({ title: "SG Starter", body: `${name} crashed.` }).show();
    }
    const projectPath = activeProjectPaths.get(projectId);
    const attempts = restartAttempts.get(projectId) ?? 0;
    if (!settings.autoRestart || !projectPath || attempts >= 3 || restartPending.has(projectId)) return;

    restartAttempts.set(projectId, attempts + 1);
    restartPending.add(projectId);
    processManager.stop(projectId); // also takes down any sibling process of a composite project
    setTimeout(() => {
      restartPending.delete(projectId);
      if (restartAttempts.has(projectId)) void startProject(projectId, projectPath); // key is removed if the user pressed Stop
    }, 3000 * (attempts + 1));
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit(); // two copies would fight over ports and processes
else app.on("second-instance", () => showWindow());

app.whenReady().then(() => {
  if (!gotLock) return;
  // No camera, microphone, notifications-by-web, geolocation, etc. for the app window.
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  registerIpcHandlers();
  registerExtraIpc({
    activeProjectPorts, openProject, startAllPinned, applyLoginItem, getInstallFailure: (id) => installer.getLastFailure(id),
    isRunningByPath: (p) => { const e = listRegisteredProjects().find((x) => normalizeProjectKey(x.projectPath) === normalizeProjectKey(p)); return !!e && processManager.isRunning(e.projectId); },
  });
  registerViewIpc({ processManager, assignments: serviceAssignments });
  registerServiceIpc({ processManager, registry: processRegistry, assignments: serviceAssignments, startProject, clearRestartState: (id) => restartAttempts.delete(id) });
  findOrphans(processRegistry); // drops dead or recycled-PID entries; real leftovers are listed in the dashboard
  wireEmitterEvents(processManager);
  wireEmitterEvents(installer);
  watchForCrashes();
  createMainWindow();
  buildTray();

  const settings = getSettings();
  applyLoginItem(settings.launchAtLogin);
  if (settings.autoStartPinned) startAllPinned();

  app.on("activate", showWindow);
});

app.on("before-quit", () => {
  quitting = true;
  processManager.stopAll();
  stopAllTunnels();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
