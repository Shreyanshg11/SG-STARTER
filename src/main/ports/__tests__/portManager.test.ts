import { describe, it, expect, afterEach } from "vitest";
import * as net from "node:net";
import { isPortAvailable, findAvailablePort } from "../portManager";
import { resolveStartPlan } from "../portPlanner";
import type { ProjectConfig } from "../../../shared/types";

let server: net.Server | null = null;

afterEach(() => {
  server?.close();
  server = null;
});

function occupyPort(port: number): Promise<void> {
  return new Promise((resolve) => {
    server = net.createServer();
    server.listen(port, "127.0.0.1", resolve);
  });
}

function baseConfig(overrides: Partial<ProjectConfig>): ProjectConfig {
  return {
    projectId: "p1",
    projectPath: "/tmp",
    projectName: "x",
    frameworkId: "react-vite",
    displayName: "React + Vite",
    ports: [],
    startCommands: [],
    installSteps: [],
    pinned: false,
    lastRunAt: null,
    createdAt: new Date().toISOString(),
    terminalPreference: "integrated",
    ...overrides,
  };
}

describe("portManager", () => {
  it("reports a free high port as available", async () => {
    expect(await isPortAvailable(54401)).toBe(true);
  });

  it("correctly detects a port that's genuinely occupied by a real server", async () => {
    await occupyPort(54402);
    expect(await isPortAvailable(54402)).toBe(false);
  });

  it("finds the next free port after a real conflict", async () => {
    await occupyPort(54403);
    const next = await findAvailablePort(54403);
    expect(next).not.toBe(54403);
    expect(next).toBeGreaterThan(54403);
  });
});

describe("resolveStartPlan", () => {
  it("rewrites an npm dev command with --port when the default port is taken", async () => {
    await occupyPort(54404);
    const config = baseConfig({
      ports: [54404],
      startCommands: [{ id: "vite-dev", label: "npm run dev", command: "npm", args: ["run", "dev"] }],
    });

    const plan = await resolveStartPlan(config);
    expect(plan.changes).toHaveLength(1);
    expect(plan.changes[0].from).toBe(54404);
    expect(plan.commands[0].args).toContain("--port");
  });

  it("rewrites a uvicorn command with --port when the default port is taken", async () => {
    await occupyPort(54405);
    const config = baseConfig({
      ports: [54405],
      startCommands: [{ id: "uvicorn-dev", label: "uvicorn", command: ".venv/bin/uvicorn", args: ["main:app"] }],
    });

    const plan = await resolveStartPlan(config);
    expect(plan.changes).toHaveLength(1);
    expect(plan.commands[0].args).toContain("--port");
  });

  it("leaves commands unchanged when there's no conflict", async () => {
    const config = baseConfig({
      ports: [54406],
      startCommands: [{ id: "vite-dev", label: "npm run dev", command: "npm", args: ["run", "dev"] }],
    });

    const plan = await resolveStartPlan(config);
    expect(plan.changes).toHaveLength(0);
    expect(plan.commands).toEqual(config.startCommands);
  });
});
