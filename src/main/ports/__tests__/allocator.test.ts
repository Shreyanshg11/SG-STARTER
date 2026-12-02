import { describe, it, expect } from "vitest";
import * as net from "node:net";
import { allocatePorts, type AllocatorDeps } from "../allocator";
import { isPortAvailable, waitForPortsFree } from "../portManager";

const deps = (busy: number[], owners: Record<number, { pid: number | null; name: string | null }> = {}, reserved: number[] = []) => {
  const calls = { owner: 0 };
  const d: AllocatorDeps = {
    isAvailable: async (p) => !busy.includes(p),
    ownerOf: async (p) => { calls.owner++; return owners[p] ?? null; },
    reserved,
  };
  return { d, calls };
};

describe("joint port allocation", () => {
  it("keeps every configured port that is free and does not ask who owns anything", async () => {
    const { d, calls } = deps([]);
    const r = await allocatePorts([{ serviceId: "web", desired: 5173 }, { serviceId: "api", desired: 8000 }], d);
    expect(r.map((a) => [a.actual, a.changed, a.failed])).toEqual([[5173, false, false], [8000, false, false]]);
    expect(calls.owner).toBe(0);
  });
  it("moves a service whose port is busy to the next free one and names the program in the way", async () => {
    const { d } = deps([8000, 8001], { 8000: { pid: 4242, name: "python.exe" } });
    const [a] = await allocatePorts([{ serviceId: "api", desired: 8000 }], d);
    expect(a).toMatchObject({ desired: 8000, actual: 8002, changed: true, failed: false, owner: { pid: 4242, name: "python.exe" } });
    expect(a.reason).toMatch(/port 8000 is in use by python\.exe \(PID 4242\); using 8002 instead/);
  });
  it("two services of one project never share a port, even if both ask for the same one", async () => {
    const { d } = deps([]);
    const r = await allocatePorts([{ serviceId: "web-a", desired: 5173 }, { serviceId: "web-b", desired: 5173 }], d);
    expect(r.map((a) => a.actual)).toEqual([5173, 5174]);
    expect(r[1].reason).toMatch(/already used by web-a/);
  });
  it("ports of services that are already running are reserved", async () => {
    const { d } = deps([], {}, [5173]);
    const [a] = await allocatePorts([{ serviceId: "api", desired: 5173 }], d);
    expect(a.actual).toBe(5174);
    expect(a.reason).toMatch(/already running/);
  });
  it("skips over runs of busy ports, and over ports another service of the plan has just taken", async () => {
    const { d } = deps([3000, 3001, 3003]);
    const r = await allocatePorts([{ serviceId: "a", desired: 3000 }, { serviceId: "b", desired: 3000 }], d);
    expect(r.map((a) => a.actual)).toEqual([3002, 3004]);
  });
  it("reports failure honestly when nothing is free in range, and keeps the configured port", async () => {
    const busy = Array.from({ length: 60 }, (_, i) => 9000 + i);
    const [a] = await allocatePorts([{ serviceId: "x", desired: 9000 }], { ...deps(busy).d, maxScan: 5 });
    expect(a).toMatchObject({ actual: 9000, changed: false, failed: true });
    expect(a.reason).toMatch(/no free port found within 5 ports/);
  });
  it("services without a port are left alone", async () => {
    const [a] = await allocatePorts([{ serviceId: "worker", desired: null }], deps([]).d);
    expect(a).toMatchObject({ actual: null, desired: null, changed: false, failed: false });
  });
  it("never goes past the last valid port", async () => {
    const [a] = await allocatePorts([{ serviceId: "x", desired: 65535 }], deps([65535]).d);
    expect(a.failed).toBe(true);
  });
  it("property: any busy set gives distinct, available ports unless reported as failed", async () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let n = 0; n < 60; n++) {
      const busy = Array.from({ length: 40 }, (_, i) => 4000 + i).filter(() => rnd() < 0.5);
      const reqs = Array.from({ length: 4 }, (_, i) => ({ serviceId: `s${i}`, desired: 4000 + Math.floor(rnd() * 8) }));
      const r = await allocatePorts(reqs, deps(busy).d);
      const ok = r.filter((a) => !a.failed);
      expect(new Set(ok.map((a) => a.actual)).size).toBe(ok.length);
      for (const a of ok) expect(busy.includes(a.actual!)).toBe(false);
    }
  });
  it("with real sockets: a port that is really taken is skipped", async () => {
    const server = net.createServer();
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const taken = (server.address() as net.AddressInfo).port;
    try {
      const [a] = await allocatePorts([{ serviceId: "x", desired: taken }], { isAvailable: isPortAvailable, ownerOf: async () => null });
      expect(a.changed).toBe(true);
      expect(a.actual).not.toBe(taken);
      expect(await isPortAvailable(a.actual!)).toBe(true);
    } finally {
      server.close();
    }
  });
});

describe("waitForPortsFree (restarts must not race the process they just stopped)", () => {
  it("returns true as soon as the port is released", async () => {
    const server = net.createServer();
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as net.AddressInfo).port;
    setTimeout(() => server.close(), 120);
    expect(await waitForPortsFree([port], 3000, isPortAvailable, 30)).toBe(true);
  });
  it("gives up with false when the port stays busy", async () => {
    const server = net.createServer();
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as net.AddressInfo).port;
    try {
      expect(await waitForPortsFree([port], 200, isPortAvailable, 30)).toBe(false);
    } finally {
      server.close();
    }
  });
});
