import * as net from "node:net";

const MAX_SCAN_ATTEMPTS = 50;

/**
 * Tries to bind a single address. Resolves true if the address is free
 * (or if this address family simply isn't supported on this machine at all
 * — e.g. IPv6 disabled/unavailable — since that's not a real conflict).
 * Resolves false only for a genuine "already in use" error.
 */
function tryListen(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once("error", (err: NodeJS.ErrnoException) => {
      resolve(err.code !== "EADDRINUSE");
    });
    tester.once("listening", () => tester.close(() => resolve(true)));
    tester.listen(port, host);
  });
}

/**
 * True only if nothing is listening on this port on EITHER the IPv4 or IPv6
 * loopback address. Checking IPv4 alone isn't enough — dev servers (Vite in
 * particular, on some Windows/Node configurations) bind to the IPv6 loopback
 * (`::1`) by default, which an IPv4-only check silently misses, making an
 * actually-occupied port look free.
 */
export async function isPortAvailable(port: number): Promise<boolean> {
  const ipv4Free = await tryListen(port, "127.0.0.1");
  if (!ipv4Free) return false;
  const ipv6Free = await tryListen(port, "::1");
  return ipv6Free;
}

/** Scans forward from `startPort` for the first free port, giving up after MAX_SCAN_ATTEMPTS. */
export async function findAvailablePort(startPort: number): Promise<number | null> {
  for (let offset = 0; offset < MAX_SCAN_ATTEMPTS; offset++) {
    const candidate = startPort + offset;
    if (await isPortAvailable(candidate)) return candidate;
  }
  return null;
}

/** Waits (up to timeoutMs) until every port is free, so a restart does not race the process it just stopped. */
export async function waitForPortsFree(ports: number[], timeoutMs = 5000, available: (p: number) => Promise<boolean> = isPortAvailable, intervalMs = 150): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    if ((await Promise.all(ports.map(available))).every(Boolean)) return true;
    if (Date.now() >= end) return false;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}
