import * as http from "node:http";
import * as net from "node:net";
import type { HealthState, ServiceHealth } from "../../shared/types";

export interface HealthProbe {
  /** does something accept TCP connections on this port? */
  tcp(port: number): Promise<boolean>;
  /** GET a path; resolves with the status code, or null if nothing answered with HTTP in time */
  http(port: number, path: string): Promise<number | null>;
}

const TIMEOUT_MS = 2000;
const HOSTS = ["127.0.0.1", "::1"];

const tcpOnce = (port: number, host: string): Promise<boolean> =>
  new Promise((resolve) => {
    const s = net.connect({ port, host });
    const done = (ok: boolean) => {
      s.destroy();
      resolve(ok);
    };
    s.setTimeout(1000, () => done(false));
    s.once("connect", () => done(true));
    s.once("error", () => done(false));
  });

/** Probes the loopback interface only, on a port SG Starter itself assigned, with fixed GET paths. */
export const realProbe: HealthProbe = {
  async tcp(port) {
    for (const h of HOSTS) if (await tcpOnce(port, h)) return true;
    return false;
  },
  http(port, path) {
    return new Promise((resolve) => {
      const req = http.request({ host: "127.0.0.1", port, path, method: "GET", timeout: TIMEOUT_MS, agent: false, headers: { Accept: "*/*", "User-Agent": "SGStarter-HealthCheck", Host: `localhost:${port}` } }, (res) => {
        res.resume(); // the body is never read: only the status matters
        resolve(res.statusCode ?? null);
        req.destroy();
      });
      req.on("timeout", () => {
        req.destroy();
        resolve(null);
      });
      req.on("error", () => resolve(null));
      req.end();
    });
  },
};

const PATHS = { backend: ["/health", "/healthz", "/api/health", "/"], frontend: ["/"], other: ["/"] } as const;
/** 2xx/3xx is a healthy answer; 401/403 means the app is up and protecting its pages. */
const okStatus = (s: number) => (s >= 200 && s < 400) || s === 401 || s === 403;

/**
 * How far an app has really come, not just whether its process exists:
 *   stopped -> started (process alive) -> listening (port accepts connections) -> responding (answers HTTP)
 *   -> healthy (a success status on a probed path). 5xx everywhere is "unhealthy".
 * "healthy" requires an HTTP success; a live process or an open port is never reported as healthy.
 */
export async function checkServiceHealth(
  input: { alive: boolean; port: number | null; role: "frontend" | "backend" | "other" },
  probe: HealthProbe = realProbe,
  now: () => Date = () => new Date()
): Promise<ServiceHealth> {
  const base = { port: input.port, url: input.port ? `http://localhost:${input.port}` : null, httpStatus: null, checkedPath: null, checkedAt: now().toISOString() };
  const out = (state: HealthState, detail: string, extra: Partial<ServiceHealth> = {}): ServiceHealth => ({ ...base, state, detail, ...extra });

  if (!input.alive) return out("stopped", "Not running.");
  if (input.port == null) return out("started", "Running, but no port is known, so it cannot be probed.");
  if (!(await probe.tcp(input.port))) return out("started", `Process is running; nothing is listening on port ${input.port} yet.`);

  let best: { status: number; path: string } | null = null;
  for (const p of PATHS[input.role]) {
    const status = await probe.http(input.port, p);
    if (status === null) continue;
    if (okStatus(status)) return out("healthy", `GET ${p} returned ${status}.`, { httpStatus: status, checkedPath: p });
    if (!best || (best.status >= 500 && status < 500)) best = { status, path: p };
  }
  if (!best) return out("listening", `Port ${input.port} accepts connections but did not answer HTTP within ${TIMEOUT_MS / 1000}s (it may not be an HTTP server).`);
  if (best.status >= 500) return out("unhealthy", `GET ${best.path} returned ${best.status}.`, { httpStatus: best.status, checkedPath: best.path });
  return out("responding", `HTTP answers (GET ${best.path} returned ${best.status}), but no probed path returned a success status.`, { httpStatus: best.status, checkedPath: best.path });
}
