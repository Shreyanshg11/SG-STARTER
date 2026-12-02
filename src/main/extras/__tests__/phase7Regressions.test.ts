import { describe, expect, it, vi, beforeEach } from "vitest";
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

// ── tunnelManager with a fake child process ─────────────────────────────────────────────────────────────
const spawned: (EventEmitter & { pid: number; stdout: EventEmitter; stderr: EventEmitter })[] = [];
const killed: number[] = [];
vi.mock("node:child_process", async (orig) => ({
  ...(await orig<typeof import("node:child_process")>()),
  spawn: vi.fn(() => {
    const c = Object.assign(new EventEmitter(), { pid: 9000 + spawned.length, stdout: new EventEmitter(), stderr: new EventEmitter() });
    spawned.push(c);
    return c;
  }),
  spawnSync: vi.fn(() => ({ status: 0 })),
}));
vi.mock("../../process/processTree", () => ({ killProcessTree: (pid: number) => void killed.push(pid) }));

import { getTunnelUrl, startTunnel, stopAllTunnels, stopTunnel } from "../tunnelManager";
import { cloneRepo, normalizeGitUrl, repoNameFromUrl } from "../gitClone";

describe("tunnelManager (Phase 7 regressions)", () => {
  beforeEach(() => { spawned.length = 0; killed.length = 0; });

  it("a stopped tunnel's late exit event does not erase its replacement", async () => {
    const first = startTunnel("p1", 3000);
    spawned[0].stdout.emit("data", Buffer.from("https://aaa.trycloudflare.com"));
    await first;
    const second = startTunnel("p1", 3000); // stops the first one
    spawned[1].stdout.emit("data", Buffer.from("https://bbb.trycloudflare.com"));
    await second;
    spawned[0].emit("exit", 0, null); // the OLD process finally reports its exit
    expect(getTunnelUrl("p1")).toBe("https://bbb.trycloudflare.com");
    stopTunnel("p1");
    expect(killed).toContain(spawned[1].pid); // the new one is still stoppable, not orphaned
  });

  it("stopAllTunnels stops every open tunnel", async () => {
    const a = startTunnel("a", 3000); spawned[0].stdout.emit("data", Buffer.from("https://a1.loca.lt")); await a;
    const b = startTunnel("b", 3001); spawned[1].stdout.emit("data", Buffer.from("https://b1.loca.lt")); await b;
    stopAllTunnels();
    expect(killed.sort()).toEqual([spawned[0].pid, spawned[1].pid].sort());
    expect(getTunnelUrl("a")).toBeNull();
    expect(getTunnelUrl("b")).toBeNull();
  });
});

describe("gitClone path safety (Phase 7 regressions)", () => {
  it("never derives '.' or '..' as a repository folder name", () => {
    for (const u of ["https://github.com/a/..", "https://github.com/a/.", "https://github.com/a/..git", "git@host:..", "https://h/x/.."]) {
      expect(repoNameFromUrl(u) ?? "null").not.toMatch(/^\.+$/);
    }
    expect(repoNameFromUrl("https://github.com/a/..")).toBeNull();
    expect(repoNameFromUrl("https://github.com/a/repo.git")).toBe("repo");
  });

  it("refuses shorthand that would clone outside the repos folder", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "sg-repos-"));
    expect(normalizeGitUrl("owner/..")).not.toBeNull(); // syntactically a URL...
    await expect(cloneRepo("owner/..", root)).rejects.toThrow(/repository name/);
    await expect(cloneRepo("owner/.", root)).rejects.toThrow(/repository name/);
    expect(fs.readdirSync(root)).toEqual([]);
  });
});
