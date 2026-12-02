import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";

/**
 * Source-level guards. They cannot run Electron, but they fail the build if someone weakens the window settings,
 * adds a link-opening path without the URL policy, loosens the CSP, or adds an IPC channel that takes a project
 * without checking it. They scan source text, so they are a regression net, not a proof.
 */
const SRC = path.resolve(__dirname, "../../..");
const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), "utf-8");

describe("Electron window settings", () => {
  const main = read("main/index.ts");
  const prefs = main.slice(main.indexOf("webPreferences: {"), main.indexOf("},", main.indexOf("webPreferences: {")));

  it("keeps the renderer isolated", () => {
    for (const must of ["contextIsolation: true", "nodeIntegration: false", "sandbox: true", "webSecurity: true", "allowRunningInsecureContent: false", "webviewTag: false"]) expect(prefs).toContain(must);
  });
  it("never turns a protection off anywhere in the main process", () => {
    for (const f of ["main/index.ts", "main/ipcExtras.ts", "main/ipcServices.ts"]) {
      expect(read(f)).not.toMatch(/nodeIntegration:\s*true|contextIsolation:\s*false|sandbox:\s*false|webSecurity:\s*false|allowRunningInsecureContent:\s*true|enableRemoteModule|nodeIntegrationInWorker|experimentalFeatures:\s*true/);
    }
  });
  it("blocks new windows, foreign navigation, webviews and every permission request", () => {
    expect(main).toMatch(/setWindowOpenHandler[\s\S]*action: "deny"/);
    expect(main).toMatch(/will-navigate[\s\S]*event\.preventDefault\(\)/);
    expect(main).toContain("will-attach-webview");
    expect(main).toMatch(/setPermissionRequestHandler\(\(_wc, _permission, callback\) => callback\(false\)\)/);
    expect(main).toMatch(/setPermissionCheckHandler\(\(\) => false\)/);
  });
  it("every openExternal call goes through the URL policy", () => {
    for (const f of ["main/index.ts", "main/ipcServices.ts"]) {
      const text = read(f);
      let i = -1;
      while ((i = text.indexOf("openExternal(", i + 1)) >= 0) expect(text.slice(Math.max(0, i - 500), i), `${f}@${i}`).toContain("parseExternalUrl");
    }
  });
  it("service URLs are built from SG Starter's own port assignments, never from renderer input", () => {
    expect(read("main/ipcServices.ts")).toMatch(/const port = d\.assignments\.get\(a\.projectId\)/);
  });
});

describe("preload bridge", () => {
  const preload = read("preload/preload.ts");
  it("exposes exactly one object and never ipcRenderer or Node modules", () => {
    expect(preload.match(/exposeInMainWorld\(/g)).toHaveLength(1);
    expect(preload).toMatch(/exposeInMainWorld\("sgStarter", api\)/);
    expect(preload).not.toMatch(/exposeInMainWorld\([^)]*ipcRenderer/);
    expect(preload).not.toMatch(/require\(["'](fs|child_process|path|os|electron)["']\)/);
    expect(preload).not.toMatch(/ipcRenderer\.sendSync/);
  });
  it("only talks over named channels (no channel name taken from the page)", () => {
    expect(preload).not.toMatch(/ipcRenderer\.(invoke|send|on)\(\s*(?!")/);
  });
});

describe("Content Security Policy", () => {
  const html = read("renderer/index.html");
  const csp = html.match(/Content-Security-Policy"\s+content="([^"]+)"/)?.[1] ?? "";
  const directives = Object.fromEntries(csp.split(";").map((d) => d.trim()).filter(Boolean).map((d) => [d.split(/\s+/)[0], d.split(/\s+/).slice(1)]));
  it("only allows the app's own scripts: no inline, eval or remote code", () => {
    expect(directives["script-src"]).toEqual(["'self'"]);
    expect(csp).not.toMatch(/unsafe-eval|unsafe-hashes|\*|https?:|data:.*script/);
  });
  it("closes the other doors", () => {
    expect(directives["object-src"]).toEqual(["'none'"]);
    expect(directives["base-uri"]).toEqual(["'none'"]);
    expect(directives["form-action"]).toEqual(["'none'"]);
    expect(directives["frame-src"]).toEqual(["'none'"]);
    expect(directives["frame-ancestors"]).toEqual(["'none'"]);
    expect(directives["connect-src"]).toEqual(["'self'"]);
    expect(directives["default-src"]).toEqual(["'self'"]);
  });
});

describe("IPC channels that take a project are guarded", () => {
  const files = ["main/index.ts", "main/ipcExtras.ts", "main/ipcServices.ts", "main/ipcViews.ts"];
  /** Only the handler's own text: the last handler in a file must not inherit guards from code that follows it (that hid project:runUpdate). */
  const ownBody = (b: string): string => {
    const ends = ["\n  });", "\n  );", "\n  ipcMain.", "\n}\n"].map((e) => b.indexOf(e)).filter((i) => i > 0);
    return ends.length ? b.slice(0, Math.min(...ends)) : b;
  };
  // Matches both `ipcMain.handle("name", ...` and the multi-line `ipcMain.handle(\n "name", ...` formatting.
  const blocks = files.flatMap((f) => read(f).split(/ipcMain\.handle\(\s*"/).slice(1).map((b) => ({ file: f, name: b.slice(0, b.indexOf('"')), text: ownBody(b) })));
  const GUARDS = ["assertRegisteredProject", "resolveServiceTarget", "runGuardedUpdate", "canCheckUpdates", "listRegisteredProjects().find", "confirmAddPath"];
  /** Channels that take a project id or path but only read/stop state or registry entries, with the reason they need no further check. */
  const UNGUARDED_BY_DESIGN: Record<string, string> = {
    "registry:list": "takes no input; lists what the user registered",
    "project:status": "reads a status for an id; unknown ids are 'stopped'",
    "project:stop": "stops processes SG Starter itself started, by id",
    "registry:remove": "removes a registry entry by id (never touches the folder)",
    "registry:togglePin": "flips a flag on a registry entry by id",
    "ports:overview": "read-only: lists registered projects' own ports and probes them on loopback; takes no input",
    "install:lastFailure": "returns a stored failure for an id (output already redacted); non-string ids return null",
    "tunnel:get": "returns a stored URL for an id; non-string ids return null",
    "tunnel:stop": "stops a tunnel SG Starter started; non-string ids are ignored",
  };

  it("finds the channels", () => expect(blocks.length).toBeGreaterThan(35));
  it("every channel that mentions a project path or id validates it, or is listed with a reason", () => {
    const loose = blocks.filter((b) => /projectPath|projectId/.test(b.text) && !GUARDS.some((g) => b.text.includes(g))).map((b) => b.name).sort();
    expect(loose).toEqual(Object.keys(UNGUARDED_BY_DESIGN).sort());
  });
  it("updates go through the trust gate and never call the installer directly", () => {
    const upd = blocks.find((b) => b.name === "project:runUpdate")!.text;
    expect(upd).toContain("runGuardedUpdate");
    expect(upd).not.toMatch(/installer\.runUpdate/);
    expect(blocks.find((b) => b.name === "project:checkUpdates")!.text).toContain("canCheckUpdates");
  });
  it("the unguarded list has no stale entries", () => {
    const names = new Set(blocks.map((b) => b.name));
    for (const n of Object.keys(UNGUARDED_BY_DESIGN)) expect(names.has(n), n).toBe(true);
  });
  it("no channel hands a raw renderer path to the shell or filesystem without a guard", () => {
    for (const b of blocks) {
      if (/shell\.openPath|fs\.(rm|unlink|writeFile|rmdir)|execFile|spawn\(/.test(b.text.split(/ipcMain\.handle\(\s*"/)[0])) {
        expect(GUARDS.some((g) => b.text.includes(g)) || ["project:add", "project:addZip", "project:exportZip"].includes(b.name), b.name).toBe(true);
      }
    }
  });
});

describe("renderer code never builds HTML or code from strings", () => {
  const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : /\.(tsx?|html)$/.test(e.name) && !/__tests__/.test(dir) ? [path.join(dir, e.name)] : []));
  const files = walk(path.join(SRC, "renderer"));
  it("has files to scan", () => expect(files.length).toBeGreaterThan(15));
  it("no dangerouslySetInnerHTML, innerHTML, eval, new Function, document.write or inline event attributes", () => {
    for (const f of files) {
      const text = fs.readFileSync(f, "utf-8");
      expect(text, f).not.toMatch(/dangerouslySetInnerHTML|\.innerHTML\s*=|\beval\s*\(|new Function\s*\(|document\.write\s*\(|\bon[a-z]+="/);
    }
  });
  it("project-supplied text (names, reasons, commands, errors) is only ever rendered as React text, in the new screens too", () => {
    for (const f of ["SetupWizard.tsx", "ViewScreens.tsx", "ServicesPanel.tsx", "SetupInfo.tsx", "AddProjectDialog.tsx"]) {
      expect(fs.readFileSync(path.join(SRC, "renderer/components", f), "utf-8"), f).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
    }
  });
  it("the renderer never opens URLs itself (window.open / location changes)", () => {
    for (const f of files) expect(fs.readFileSync(f, "utf-8"), f).not.toMatch(/window\.open\s*\(|location\.(href|assign|replace)\s*=/);
  });
});

describe("actions that expose or add things ask first and never take a port or path from the page", () => {
  const blockOf = (file: string, name: string) => {
    const t = read(file);
    const i = t.search(new RegExp(`ipcMain\\.handle\\(\\s*"${name}"`));
    expect(i, name).toBeGreaterThanOrEqual(0);
    const rest = t.slice(i + 10);
    const j = rest.search(/ipcMain\.handle\(\s*"/);
    return j < 0 ? rest : rest.slice(0, j);
  };
  it("tunnel:start confirms natively and uses SG Starter's own port record", () => {
    const b = blockOf("main/ipcExtras.ts", "tunnel:start");
    expect(b).toContain("confirmTunnel(");
    expect(b).toContain("activeProjectPorts.get(");
    expect(b).not.toMatch(/fallbackPort|a\.port|args\.port/);
  });
  it("actions:openBrowser opens only a running service's recorded port", () => {
    const b = blockOf("main/index.ts", "actions:openBrowser");
    expect(b).toContain("activeProjectPorts.get(");
    expect(b).toContain("isRunning(");
    expect(b).not.toMatch(/fallbackPort|args\.port/);
  });
  it("project:addFromPath validates the path shape and asks before registering a dropped folder or ZIP", () => {
    const b = blockOf("main/index.ts", "project:addFromPath");
    expect(b).toContain("path.isAbsolute");
    expect(b).toContain("confirmAddPath(");
    expect(b.indexOf("confirmAddPath(")).toBeLessThan(b.indexOf("openProject("));
    expect(b.indexOf("confirmAddPath(")).toBeLessThan(b.indexOf("extractProjectZip("));
  });
  it("env:applySync recomputes the plan in main and confirms natively", () => {
    const b = blockOf("main/ipcServices.ts", "env:applySync");
    expect(b).toContain("planEnvSync(");
    expect(b).toContain("applyEnvSync(");
  });
  it("logs:read checks the project", () => expect(blockOf("main/index.ts", "logs:read")).toContain("assertRegisteredProject"));
});
