"use strict";
/**
 * Real-process smoke test for the BUILT main-process modules (run `npm run build` first):
 *   node docs/windows-qa/process-smoke.js
 * It starts, stops and kills real (harmless, idle) Node processes through the same code SG Starter uses, so on Windows it
 * exercises the real spawn routes, taskkill and the PowerShell process-table lookups. It touches only a temp folder and
 * the processes it starts itself. Exit code 0 = every check passed.
 */
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const cp = require("node:child_process");

const root = path.resolve(__dirname, "..", "..");
const dist = (p) => require(path.join(root, "dist", "main", p));
const { ProcessManager } = dist("process/processManager.js");
const { ProcessRegistry } = dist("process/processRegistry.js");
const { findOrphans, stopOrphans } = dist("process/orphans.js");
const { killProcessTree } = dist("process/processTree.js");
const { canonicalPath } = dist("utils/pathKey.js");

const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`); };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 10000) { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(100); } return false; }
const IDLE = "setInterval(()=>{},1000)";
const spawnIdle = () => { const c = cp.spawn(process.execPath, ["-e", IDLE], { detached: true, stdio: "ignore" }); c.unref(); return c; };

(async () => {
  console.log(`platform=${process.platform} node=${process.version} os=${os.release()}`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sg smoke "));
  const cleanup = [];

  // 1. launch and stop, including a grandchild (taskkill /T on Windows, process-group walk on POSIX)
  const pidFile = path.join(tmp, "grandchild.pid");
  const parentBody = `const c=require("child_process").spawn(process.execPath,["-e",${JSON.stringify(IDLE)}],{stdio:"ignore"});require("fs").writeFileSync(${JSON.stringify(pidFile)},String(c.pid));${IDLE}`;
  const pm = new ProcessManager();
  pm.start("smoke", tmp, [{ id: "tree", label: "tree", command: process.execPath, args: ["-e", parentBody] }]);
  const up = await waitFor(() => pm.getPids("smoke").length > 0 && fs.existsSync(pidFile) && pm.getPids("smoke").every(alive));
  const parents = pm.getPids("smoke");
  const grandchild = up ? Number(fs.readFileSync(pidFile, "utf-8")) : 0;
  check("launch: service and its child process are running (arguments with quotes and spaces in the path reached node intact)", up && alive(grandchild), `pids ${parents} / ${grandchild}`);
  pm.stop("smoke");
  check("stop: the whole process tree is gone", await waitFor(() => parents.every((p) => !alive(p)) && !alive(grandchild)));

  // 2. a .cmd shim (npm.cmd on Windows) through the cmd.exe route
  pm.start("shim", tmp, [{ id: "npmv", label: "npm", command: "npm", args: ["--version"] }]);
  const exited = await waitFor(() => pm.getServices("shim").some((s) => s.exitedAt != null), 30000);
  check("npm (npm.cmd on Windows) runs through the shell route and exits 0", exited && pm.getServices("shim").every((s) => s.exitCode === 0), `exit ${JSON.stringify(pm.getServices("shim").map((s) => s.exitCode))}`);

  // 3. orphan handling with REAL start times
  const tracked = spawnIdle(), unrelated = spawnIdle(), recycled = spawnIdle();
  cleanup.push(unrelated.pid, recycled.pid, tracked.pid);
  await sleep(1500);
  const registry = new ProcessRegistry(path.join(tmp, "running.json"));
  registry.record({ projectId: "smoke", projectPath: tmp, commandId: "tracked", pid: tracked.pid, startedAtMs: Date.now() - 1500 });
  registry.record({ projectId: "smoke", projectPath: tmp, commandId: "recycled", pid: recycled.pid, startedAtMs: Date.now() - 3 * 3600 * 1000 }); // "launched" hours before this PID's real start
  const listed = findOrphans(registry).map((o) => o.pid);
  check("orphan detection lists the verified process", listed.includes(tracked.pid), `listed ${listed}`);
  check("orphan detection does NOT list a PID whose real start time does not match (recycled PID)", !listed.includes(recycled.pid));
  const stopped = stopOrphans(registry, (pid) => killProcessTree(pid, "SIGKILL"));
  check("stopOrphans stops only the verified process", stopped.length === 1 && stopped[0] === tracked.pid, `stopped ${stopped}`);
  check("the verified orphan is really gone", await waitFor(() => !alive(tracked.pid)));
  check("an unrelated process that is not in the registry is untouched", alive(unrelated.pid));
  check("the recycled-PID process is untouched", alive(recycled.pid));
  check("both stale and stopped entries are dropped from running.json", new ProcessRegistry(path.join(tmp, "running.json")).list().length === 0);

  // 4. PID guard: invalid PIDs are ignored, the system survives
  let threw = false;
  try { for (const pid of [0, 1, 2, 3, 4, -1, 1.5, 2 ** 31]) killProcessTree(pid, "SIGKILL"); } catch { threw = true; }
  check("killProcessTree ignores 0, 1, 2-4, negative, fractional and out-of-range PIDs without error", !threw);

  // 5. junction (directory link; needs no privilege on Windows)
  try {
    const target = fs.mkdtempSync(path.join(os.tmpdir(), "sg-target-"));
    const link = path.join(tmp, "junction");
    fs.symlinkSync(target, link, "junction");
    check("a junction resolves to its real folder (canonical path)", canonicalPath(link) === canonicalPath(target), `${canonicalPath(link)} -> ${canonicalPath(target)}`);
  } catch (e) { check("a junction resolves to its real folder (canonical path)", false, String(e)); }

  for (const pid of cleanup) { try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ } }
  pm.stopAll();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error("smoke test crashed:", e); process.exit(2); });
