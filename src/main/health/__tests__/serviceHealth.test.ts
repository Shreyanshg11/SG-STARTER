import { describe, it, expect, afterEach } from "vitest";
import * as http from "node:http";
import * as net from "node:net";
import { checkServiceHealth, realProbe, type HealthProbe } from "../serviceHealth";

const servers: (http.Server | net.Server)[] = [];
afterEach(() => { while (servers.length) servers.pop()!.close(); });
const listen = <T extends http.Server | net.Server>(s: T) => new Promise<{ s: T; port: number }>((r) => { servers.push(s); s.listen(0, "127.0.0.1", () => r({ s, port: (s.address() as net.AddressInfo).port })); });
const httpServer = (handler: (url: string) => number) => listen(http.createServer((req, res) => { res.statusCode = handler(req.url ?? "/"); res.end("x"); }));
const freePort = async () => { const { s, port } = await listen(net.createServer()); await new Promise((r) => s.close(r)); servers.pop(); return port; };
const check = (port: number | null, over: Partial<Parameters<typeof checkServiceHealth>[0]> = {}) => checkServiceHealth({ alive: true, port, role: "backend", ...over });

describe("health is more than 'the process exists'", () => {
  it("not alive → stopped, whatever the port says", async () => {
    const { port } = await httpServer(() => 200);
    expect((await check(port, { alive: false })).state).toBe("stopped");
  });
  it("alive but no port known → only 'started' (it cannot be verified)", async () => {
    const h = await check(null);
    expect(h.state).toBe("started");
    expect(h.url).toBeNull();
  });
  it("alive but nothing listening yet → 'started', never healthy", async () => {
    const h = await check(await freePort());
    expect(h.state).toBe("started");
    expect(h.detail).toMatch(/nothing is listening/);
  });
  it("a port that accepts connections but never speaks HTTP → 'listening'", async () => {
    const { port } = await listen(net.createServer((sock) => sock.on("error", () => undefined)));
    const h = await check(port, { role: "frontend" });
    expect(h.state).toBe("listening");
    expect(h.httpStatus).toBeNull();
  }, 10_000);
  it("a 2xx answer → healthy, with the path that answered", async () => {
    const { port } = await httpServer(() => 200);
    expect(await check(port)).toMatchObject({ state: "healthy", httpStatus: 200, checkedPath: "/health", url: `http://localhost:${port}` });
  });
  it("a backend is probed on its health endpoints first, then /", async () => {
    const { port } = await httpServer((u) => (u === "/healthz" ? 200 : 404));
    expect(await check(port)).toMatchObject({ state: "healthy", checkedPath: "/healthz" });
    const root = await httpServer((u) => (u === "/" ? 204 : 404));
    expect(await check(root.port)).toMatchObject({ state: "healthy", checkedPath: "/" });
  });
  it("redirects count as healthy; 401/403 mean the app is up and protecting itself", async () => {
    expect((await check((await httpServer(() => 302)).port, { role: "frontend" })).state).toBe("healthy");
    expect((await check((await httpServer(() => 401)).port)).state).toBe("healthy");
    expect((await check((await httpServer(() => 403)).port)).state).toBe("healthy");
  });
  it("HTTP answers but no probed path succeeds (all 404) → 'responding', not healthy", async () => {
    const h = await check((await httpServer(() => 404)).port);
    expect(h.state).toBe("responding");
    expect(h.detail).toMatch(/no probed path returned a success status/);
  });
  it("server errors everywhere → 'unhealthy'", async () => {
    expect((await check((await httpServer(() => 500)).port)).state).toBe("unhealthy");
    expect((await check((await httpServer(() => 503)).port, { role: "frontend" })).state).toBe("unhealthy");
  });
  it("a 404 on /health but a 200 on / is still healthy (apps without a health route)", async () => {
    expect((await check((await httpServer((u) => (u === "/" ? 200 : 404))).port)).state).toBe("healthy");
  });
  it("a 500 on /health with a 200 on / is healthy: the page itself works", async () => {
    expect((await check((await httpServer((u) => (u === "/health" ? 500 : 200))).port)).state).toBe("healthy");
  });
  it("frontends are only probed on /", async () => {
    const seen: string[] = [];
    const probe: HealthProbe = { tcp: async () => true, http: async (_p, path) => (seen.push(path), 404) };
    await checkServiceHealth({ alive: true, port: 1, role: "frontend" }, probe);
    expect(seen).toEqual(["/"]);
  });
});

describe("the probe itself is safe", () => {
  it("only ever connects to the loopback interface, with fixed paths and GET", async () => {
    const seen: { host?: string; method?: string; url?: string; ua?: string }[] = [];
    const { port } = await listen(http.createServer((req, res) => { seen.push({ host: req.headers.host, method: req.method, url: req.url, ua: req.headers["user-agent"] }); res.end("ok"); }));
    await check(port);
    expect(seen.length).toBeGreaterThan(0);
    for (const r of seen) { expect(r.method).toBe("GET"); expect(r.host).toBe(`localhost:${port}`); expect(r.ua).toBe("SGStarter-HealthCheck"); }
    expect(seen.map((r) => r.url)).toEqual(["/health"]);
  });
  it("does not follow redirects to elsewhere", async () => {
    const { port } = await httpServer(() => 301);
    expect(await realProbe.http(port, "/")).toBe(301);
  });
  it("a hung server times out instead of blocking the dashboard", async () => {
    const { port } = await listen(http.createServer(() => undefined));
    const started = Date.now();
    expect(await realProbe.http(port, "/")).toBeNull();
    expect(Date.now() - started).toBeLessThan(5000);
  }, 10_000);
});
