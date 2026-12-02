import { describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { forceKillIfAlive } from "../processManager";

describe("forceKillIfAlive (a program that ignores SIGTERM must not outlive the app)", () => {
  it("SIGKILLs a process that ignores SIGTERM, and is a no-op for a dead pid", async () => {
    if (process.platform === "win32") return; // Windows uses taskkill /F (immediate); verified manually
    const child = spawn(process.execPath, ["-e", "process.on('SIGTERM',()=>{});setInterval(()=>{},1000)"], { stdio: "ignore" });
    const exited = new Promise<string | null>((r) => child.on("exit", (_c, s) => r(s)));
    await new Promise((r) => setTimeout(r, 400));
    child.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 300));
    expect(child.exitCode).toBeNull(); // still alive: it ignored SIGTERM
    forceKillIfAlive(child.pid!);
    expect(await exited).toBe("SIGKILL");
    expect(() => forceKillIfAlive(child.pid!)).not.toThrow();
  });
});
