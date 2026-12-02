import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { ProcessManager } from "../processManager";
import type { LogEvent } from "../../../shared/types";

// These tests spawn real shell processes (bash -c "..."), so they're POSIX-only.
// On Windows CI, swap the commands for their cmd.exe equivalents or run under WSL.
const describePosix = process.platform === "win32" ? describe.skip : describe;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** A long-running node process that records its own PID, so tests can check real OS state instead of grepping `ps`. */
function nodeServer(pidFile: string) {
  return {
    command: process.execPath,
    args: ["-e", `require("fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(()=>{},1000)`],
  };
}
async function readPidFile(file: string): Promise<number> {
  for (let i = 0; i < 60; i++) {
    if (fs.existsSync(file) && fs.readFileSync(file, "utf-8")) return Number(fs.readFileSync(file, "utf-8"));
    await sleep(50);
  }
  throw new Error(`pid file never appeared: ${file}`);
}
function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describePosix("ProcessManager", () => {
  let pm: ProcessManager;

  beforeEach(() => {
    pm = new ProcessManager();
  });

  afterEach(() => {
    // Best-effort cleanup in case a test fails before stopping its own processes.
    for (const id of ["proj-a", "proj-b", "proj-c", "proj-d"]) pm.stop(id);
  });

  it("starts a process and reports status=running", async () => {
    pm.start("proj-a", "/tmp", [{ id: "server", label: "server", command: "bash", args: ["-c", "sleep 30"] }]);
    await sleep(200);
    expect(pm.getStatus("proj-a")).toBe("running");
  });

  it("stop() kills the whole process tree (child and grandchild), not just the in-memory status", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sgpm-"));
    const childFile = path.join(tmpDir, "child.pid");
    const grandFile = path.join(tmpDir, "grand.pid");
    const grand = `require("fs").writeFileSync(${JSON.stringify(grandFile)}, String(process.pid)); setInterval(()=>{},1000)`;
    const script =
      `require("fs").writeFileSync(${JSON.stringify(childFile)}, String(process.pid));` +
      `require("child_process").spawn(process.execPath, ["-e", ${JSON.stringify(grand)}], {stdio:"ignore"});` +
      `setInterval(()=>{},1000)`;
    pm.start("proj-a", tmpDir, [{ id: "server", label: "server", command: process.execPath, args: ["-e", script] }]);

    const readPid = async (file: string): Promise<number> => {
      for (let i = 0; i < 60; i++) {
        if (fs.existsSync(file) && fs.readFileSync(file, "utf-8")) return Number(fs.readFileSync(file, "utf-8"));
        await sleep(50);
      }
      throw new Error(`pid file never appeared: ${file}`);
    };
    const childPid = await readPid(childFile);
    const grandPid = await readPid(grandFile);
    const alive = (pid: number) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    expect(alive(childPid) && alive(grandPid)).toBe(true);

    pm.stop("proj-a");
    for (let i = 0; i < 40 && (alive(childPid) || alive(grandPid)); i++) await sleep(50);

    expect(pm.getStatus("proj-a")).toBe("stopped");
    expect(alive(childPid)).toBe(false);
    expect(alive(grandPid)).toBe(false);
  });

  it("sets status=error when a process exits non-zero", async () => {
    pm.start("proj-b", "/tmp", [{ id: "bad", label: "bad", command: "bash", args: ["-c", "exit 1"] }]);
    await sleep(200);
    expect(pm.getStatus("proj-b")).toBe("error");
  });

  it("marks a composite project as error if one command crashes, without killing the surviving command", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sgpm-"));
    const front = nodeServer(path.join(dir, "front.pid"));
    pm.start("proj-c", dir, [
      { id: "frontend", label: "frontend", ...front },
      { id: "backend", label: "backend", command: process.execPath, args: ["-e", "process.exit(1)"] },
    ]);
    const frontPid = await readPidFile(path.join(dir, "front.pid"));
    await sleep(300);

    expect(pm.getStatus("proj-c")).toBe("error");
    expect(pidAlive(frontPid)).toBe(true);
    pm.stop("proj-c");
  });

  it("stopping one project never affects another project's processes", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sgpm-"));
    pm.start("proj-a", dir, [{ id: "server", label: "server", ...nodeServer(path.join(dir, "a.pid")) }]);
    pm.start("proj-d", dir, [{ id: "server", label: "server", ...nodeServer(path.join(dir, "d.pid")) }]);
    const aPid = await readPidFile(path.join(dir, "a.pid"));
    const dPid = await readPidFile(path.join(dir, "d.pid"));

    pm.stop("proj-a");
    for (let i = 0; i < 40 && pidAlive(aPid); i++) await sleep(50);

    expect(pm.getStatus("proj-a")).toBe("stopped");
    expect(pidAlive(aPid)).toBe(false);
    expect(pm.getStatus("proj-d")).toBe("running");
    expect(pidAlive(dPid)).toBe(true);
  });

  it("emits log events for stdout output", async () => {
    const logs: LogEvent[] = [];
    pm.on("log", (log) => logs.push(log));

    pm.start("proj-a", "/tmp", [{ id: "server", label: "server", command: "bash", args: ["-c", "echo hello-from-test"] }]);
    await sleep(200);

    expect(logs.some((l) => l.stream === "stdout" && l.chunk.includes("hello-from-test"))).toBe(true);
  });
});
