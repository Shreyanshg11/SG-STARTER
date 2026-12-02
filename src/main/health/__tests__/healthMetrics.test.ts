import { describe, it, expect } from "vitest";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { getProcessResourceUsage, getProjectDirectorySizeMB, getDependencyCounts } from "../healthMetrics";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const describePosix = process.platform === "win32" ? describe.skip : describe;

describePosix("healthMetrics", () => {
  it("reports real CPU/RAM for a real running process, and null once it's gone", async () => {
    const child = spawn("bash", ["-c", "for i in $(seq 1 100000000); do :; done"]);
    await sleep(300);

    const usage = getProcessResourceUsage([child.pid!]);
    expect(usage).not.toBeNull();
    expect(usage!.memoryMB).toBeGreaterThan(0);

    child.kill("SIGKILL");
    await sleep(200);
    expect(getProcessResourceUsage([child.pid!])).toBeNull();
  }, 10000);

  it("measures real directory size", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sgstarter-health-test-"));
    fs.writeFileSync(path.join(dir, "a.txt"), "x".repeat(1024 * 1024));

    const sizeMB = getProjectDirectorySizeMB(dir);
    expect(sizeMB).not.toBeNull();
    expect(sizeMB!).toBeGreaterThanOrEqual(1);

    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("counts dependencies from a real package.json and requirements.txt", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sgstarter-deps-test-"));
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ dependencies: { react: "^18" }, devDependencies: { vite: "^5", typescript: "^5" } })
    );
    fs.writeFileSync(path.join(dir, "requirements.txt"), "fastapi\nuvicorn\n# comment\n\n");

    expect(getDependencyCounts(dir)).toEqual({ npm: 3, python: 2 });

    fs.rmSync(dir, { recursive: true, force: true });
  });
});
