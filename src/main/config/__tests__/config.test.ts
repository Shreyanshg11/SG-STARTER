import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

let scratchHome: string;
let originalHome: string | undefined;

beforeEach(() => {
  scratchHome = fs.mkdtempSync(path.join(os.tmpdir(), "sgstarter-home-"));
  originalHome = process.env.HOME;
  process.env.HOME = scratchHome;
  process.env.USERPROFILE = scratchHome;
});

afterEach(() => {
  fs.rmSync(scratchHome, { recursive: true, force: true });
  if (originalHome) process.env.HOME = originalHome;
});

describe("project config + registry", () => {
  it("creates a config on first run and reuses it (same projectId) on the second", async () => {
    const { loadOrCreateProjectConfig } = await import("../projectConfig");
    const { runDetection } = await import("../../detection/engine");
    const { buildProjectContext } = await import("../../detection/contextBuilder");

    const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "sgstarter-proj-"));
    fs.writeFileSync(
      path.join(projectDir, "package.json"),
      JSON.stringify({ dependencies: { react: "^18" }, devDependencies: { vite: "^5" } })
    );
    fs.writeFileSync(path.join(projectDir, "vite.config.ts"), "export default {}");

    const outcome = runDetection(projectDir);
    expect(outcome.result).not.toBeNull();
    const ctx = buildProjectContext(projectDir);

    const first = loadOrCreateProjectConfig(projectDir, outcome.result!, ctx);
    expect(first.isFirstRun).toBe(true);
    expect(fs.existsSync(path.join(projectDir, ".sgstarter", "config.json"))).toBe(true);

    const second = loadOrCreateProjectConfig(projectDir, outcome.result!, ctx);
    expect(second.isFirstRun).toBe(false);
    expect(second.config.projectId).toBe(first.config.projectId);

    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  it("registry upsert, pin, and recordRun round-trip through global-config.json", async () => {
    const { upsertRegistryEntry, listRegisteredProjects, setPinned, recordRun } = await import("../projectRegistry");

    upsertRegistryEntry({
      projectId: "test-id-1",
      projectPath: "/fake/path",
      projectName: "fake-project",
      frameworkId: "react-vite",
      displayName: "React + Vite",
      pinned: false,
      lastRunAt: null,
      createdAt: new Date().toISOString(),
    });

    expect(listRegisteredProjects().map((p) => p.projectId)).toContain("test-id-1");

    const pinned = setPinned("test-id-1", true);
    expect(pinned?.pinned).toBe(true);

    recordRun("test-id-1");
    const afterRun = listRegisteredProjects().find((p) => p.projectId === "test-id-1");
    expect(afterRun?.lastRunAt).not.toBeNull();
  });
});
