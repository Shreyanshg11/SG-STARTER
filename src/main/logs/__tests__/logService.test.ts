import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { appendLog, readLog, listLogBuckets } from "../logService";

function mkTempProjectDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "sgstarter-logs-test-"));
}

describe("logService", () => {
  it("separates stdout/stderr per commandId and aggregates system events into one bucket", () => {
    const dir = mkTempProjectDir();

    appendLog(dir, { projectId: "p1", commandId: "vite-dev", stream: "stdout", chunk: "Local: http://localhost:5173", timestamp: new Date().toISOString() });
    appendLog(dir, { projectId: "p1", commandId: "uvicorn-dev", stream: "stdout", chunk: "Uvicorn running", timestamp: new Date().toISOString() });
    appendLog(dir, { projectId: "p1", commandId: "vite-dev", stream: "system", chunk: "Process exited (code=0)", timestamp: new Date().toISOString() });

    expect(listLogBuckets(dir).sort()).toEqual(["system", "uvicorn-dev", "vite-dev"]);
    expect(readLog(dir, "vite-dev")).toHaveLength(1);
    expect(readLog(dir, "uvicorn-dev")).toHaveLength(1);
    expect(readLog(dir, "system")[0]).toContain("[vite-dev]");

    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("supports case-insensitive search and a line limit", () => {
    const dir = mkTempProjectDir();
    appendLog(dir, { projectId: "p1", commandId: "server", stream: "stdout", chunk: "first line", timestamp: new Date().toISOString() });
    appendLog(dir, { projectId: "p1", commandId: "server", stream: "stdout", chunk: "WARNING: something", timestamp: new Date().toISOString() });
    appendLog(dir, { projectId: "p1", commandId: "server", stream: "stdout", chunk: "third line", timestamp: new Date().toISOString() });

    expect(readLog(dir, "server", { search: "warning" })).toHaveLength(1);
    expect(readLog(dir, "server", { limit: 1 })[0]).toContain("third line");

    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("returns an empty array for a bucket that was never written", () => {
    const dir = mkTempProjectDir();
    expect(readLog(dir, "nonexistent")).toEqual([]);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
