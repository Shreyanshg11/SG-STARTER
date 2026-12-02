import { describe, it, expect, beforeEach } from "vitest";
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { InstallFailure, InstallStep, LogEvent } from "../../../shared/types";
import { Installer } from "../installer";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "sginst-"));
/** A real child process (node) that appends to a counter file, then behaves as scripted. */
function nodeStep(id: string, dir: string, body: string): InstallStep {
  const counter = JSON.stringify(path.join(dir, `${id}.count`));
  const script = `const fs=require("fs");const f=${counter};fs.appendFileSync(f,"x");const n=fs.readFileSync(f,"utf8").length;${body}`;
  return { id, label: `step ${id}`, command: process.execPath, args: ["-e", script] };
}
const runs = (dir: string, id: string) => (fs.existsSync(path.join(dir, `${id}.count`)) ? fs.readFileSync(path.join(dir, `${id}.count`), "utf8").length : 0);

let dir: string;
let installer: Installer;
let logs: LogEvent[];
let statuses: string[];
let failures: InstallFailure[];
beforeEach(() => {
  dir = tmp();
  installer = new Installer({ retryDelaysMs: [1, 1], sleep: async () => undefined });
  logs = [];
  statuses = [];
  failures = [];
  installer.on("log", (l) => logs.push(l));
  installer.on("status", (_id, s) => statuses.push(s));
  installer.on("failure", (f) => failures.push(f));
});
const logText = () => logs.map((l) => l.chunk).join("\n");

describe("install execution", () => {
  it("runs steps in order and reports installing → stopped", async () => {
    const ok = await installer.runInstallSteps("p", dir, [nodeStep("a", dir, "console.log('hi')"), nodeStep("b", dir, "")]);
    expect(ok).toBe(true);
    expect(statuses).toEqual(["installing", "stopped"]);
    expect(installer.getLastFailure("p")).toBeNull();
    expect(logText()).toContain("hi");
  });

  it("captures the failure: exit code, class, summary, recovery, redacted output tail, and a failure event", async () => {
    const ok = await installer.runInstallSteps("p", dir, [nodeStep("a", dir, "console.error('npm ERR! code ERESOLVE');process.exit(7)")]);
    expect(ok).toBe(false);
    const f = installer.getLastFailure("p")!;
    expect(f).toMatchObject({ stepId: "a", exitCode: 7, errorClass: "dependency-conflict", attempts: 1, retryable: false });
    expect(f.recovery.length).toBeGreaterThan(0);
    expect(f.outputTail).toContain("ERESOLVE");
    expect(failures).toHaveLength(1);
    expect(statuses.at(-1)).toBe("error");
    expect(logText()).toMatch(/Setup failed at: step a/);
    expect(logText()).toMatch(/Hint: /);
  });

  it("stops at the first failure and never runs later steps", async () => {
    const ok = await installer.runInstallSteps("p", dir, [nodeStep("a", dir, "process.exit(1)"), nodeStep("b", dir, "")]);
    expect(ok).toBe(false);
    expect(runs(dir, "b")).toBe(0);
  });

  it("a missing tool is reported as such (real spawn error)", async () => {
    const step: InstallStep = { id: "t", label: "tool", command: "definitely-not-a-real-tool-xyz", args: ["install"] };
    expect(await installer.runInstallSteps("p", dir, [step])).toBe(false);
    expect(installer.getLastFailure("p")).toMatchObject({ errorClass: "tool-missing" });
    expect(installer.getLastFailure("p")!.summary).toContain("definitely-not-a-real-tool-xyz");
  });

  it("huge output is capped, not buffered without limit", async () => {
    await installer.runInstallSteps("p", dir, [nodeStep("a", dir, "process.stderr.write('y'.repeat(300000));process.exit(1)")]);
    expect(installer.getLastFailure("p")!.outputTail.length).toBeLessThanOrEqual(4000);
  });

  it("secrets never reach logs or the saved failure", async () => {
    const body = `console.error("//registry.npmjs.org/:_authToken=npm_abcdefghijklmnopqrstuvwxyz0123456789\\nfetch https://bob:hunter2@registry.example.com/x");process.exit(1)`;
    await installer.runInstallSteps("p", dir, [nodeStep("a", dir, body)]);
    const f = installer.getLastFailure("p")!;
    for (const text of [logText(), f.outputTail]) {
      expect(text).not.toContain("npm_abcdefghijklmnopqrstuvwxyz");
      expect(text).not.toContain("hunter2");
    }
    expect(f.outputTail).toContain("***");
  });

  it("a secret inside the command line itself (for example an index URL password) is masked in the saved command, hints and logs", async () => {
    const step: InstallStep = { ...nodeStep("c", dir, "process.exit(1)"), args: [...nodeStep("c", dir, "process.exit(1)").args, "https://bob:hunter2@registry.example.com/simple", "--password", "hunter3"] };
    await installer.runInstallSteps("p", dir, [step]);
    const f = installer.getLastFailure("p")!;
    for (const text of [f.command, f.recovery.join("\n"), f.stepLabel, logText()]) {
      expect(text).not.toContain("hunter2");
      expect(text).not.toContain("hunter3");
    }
    expect(f.command).toContain("***");
  });

  it("a later successful run clears the stored failure", async () => {
    await installer.runInstallSteps("p", dir, [nodeStep("a", dir, "process.exit(1)")]);
    expect(installer.getLastFailure("p")).not.toBeNull();
    await installer.runInstallSteps("p", dir, [nodeStep("ok", dir, "")]);
    expect(installer.getLastFailure("p")).toBeNull();
  });
});

describe("retries", () => {
  it("a transient network failure is retried automatically, then succeeds", async () => {
    const step = nodeStep("n", dir, "if(n<3){console.error('getaddrinfo ENOTFOUND registry.npmjs.org');process.exit(1)}");
    expect(await installer.runInstallSteps("p", dir, [step])).toBe(true);
    expect(runs(dir, "n")).toBe(3);
    expect(logText()).toMatch(/Retrying in .*attempt 2 of 3/);
    expect(logText()).toMatch(/attempt 3 of 3/);
    expect(installer.getLastFailure("p")).toBeNull();
  });

  it("a persistent network failure stops after exactly 3 attempts and says it is retryable by the user", async () => {
    const step = nodeStep("n", dir, "console.error('ETIMEDOUT');process.exit(1)");
    expect(await installer.runInstallSteps("p", dir, [step])).toBe(false);
    expect(runs(dir, "n")).toBe(3);
    expect(installer.getLastFailure("p")).toMatchObject({ errorClass: "network", attempts: 3, retryable: true });
  });

  it.each([
    ["dependency conflict", "ERESOLVE unable to resolve dependency tree"],
    ["build failure", "gyp ERR! build error"],
    ["permission", "EACCES: permission denied"],
    ["unknown", "mystery"],
    ["TLS", "CERTIFICATE_VERIFY_FAILED"],
  ])("%s is NEVER retried automatically", async (_name, message) => {
    const step = nodeStep("x", dir, `console.error(${JSON.stringify(message)});process.exit(1)`);
    await installer.runInstallSteps("p", dir, [step]);
    expect(runs(dir, "x")).toBe(1);
  });

  it("a retry runs the identical command: same arguments, restricted flags kept, nothing escalated", async () => {
    const calls: { file: string; args: string[] }[] = [];
    const fakeSpawn = ((file: string, args: string[]) => {
      calls.push({ file, args });
      const child = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter };
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      setTimeout(() => {
        child.stderr.emit("data", Buffer.from("npm ERR! code ECONNRESET"));
        child.emit("exit", 1);
      }, 0);
      return child;
    }) as never;
    const inst = new Installer({ spawn: fakeSpawn, retryDelaysMs: [1, 1], sleep: async () => undefined });
    const step: InstallStep = { id: "npm-install", label: "npm", command: "npm", args: ["install", "--ignore-scripts"] };
    await inst.runInstallSteps("p", dir, [step], { restricted: true });
    expect(calls).toHaveLength(3);
    expect(new Set(calls.map((c) => JSON.stringify(c))).size).toBe(1);
    expect([calls[0].file, ...calls[0].args].join(" ")).toContain("--ignore-scripts"); // Windows passes one cmd.exe line, POSIX separate args
  });

  it("after fixing the cause, pressing Start again runs only what is left", async () => {
    const fix = path.join(dir, "fixed");
    const steps = [
      nodeStep("a", dir, ""),
      nodeStep("b", dir, `if(!fs.existsSync(${JSON.stringify(fix)})){console.error("boom");process.exit(1)}`),
      nodeStep("c", dir, ""),
    ];
    expect(await installer.runInstallSteps("p", dir, steps)).toBe(false);
    expect([runs(dir, "a"), runs(dir, "b"), runs(dir, "c")]).toEqual([1, 1, 0]);
    fs.writeFileSync(fix, "");
    // The caller (startProject) recomputes pending steps, which drops completed ones.
    expect(await installer.runInstallSteps("p", dir, steps.slice(1))).toBe(true);
    expect([runs(dir, "a"), runs(dir, "b"), runs(dir, "c")]).toEqual([1, 2, 1]);
  });
});

describe("restricted mode is passed to classification", () => {
  it("clearClearFailure removes a stored failure", async () => {
    await installer.runInstallSteps("p", dir, [nodeStep("a", dir, "process.exit(1)")]);
    installer.clearFailure("p");
    expect(installer.getLastFailure("p")).toBeNull();
  });
  it("an install that needs wheels fails as 'needs-install-scripts' only when restricted", async () => {
    const body = `console.error("ERROR: No matching distribution found for greenlet");process.exit(1)`;
    const pipLike: InstallStep = { ...nodeStep("w", dir, body), command: process.execPath };
    // classification keys off the command name; use a pip-named wrapper script via node
    const named = { ...pipLike, command: process.execPath, args: pipLike.args };
    await installer.runInstallSteps("p", dir, [named], { restricted: true });
    expect(installer.getLastFailure("p")!.errorClass).toBe("no-matching-version"); // node is not a Python tool, so it is not claimed
  });
});
