import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { killProcessTree } from "../process/processTree";
import { resolveCommand } from "../utils/platformCommand";

interface Tunnel {
  child: ChildProcess;
  url: string | null;
}
const tunnels = new Map<string, Tunnel>();

export function extractTunnelUrl(text: string): string | null {
  return text.match(/https:\/\/[a-z0-9-]+\.(?:trycloudflare\.com|loca\.lt)/i)?.[0] ?? null;
}

function hasCloudflared(): boolean {
  try {
    return spawnSync(process.platform === "win32" ? "where" : "which", ["cloudflared"], { stdio: "ignore" }).status === 0;
  } catch {
    return false;
  }
}

export const tunnelTool = (): "cloudflared" | "localtunnel" => (hasCloudflared() ? "cloudflared" : "localtunnel");

export function getTunnelUrl(projectId: string): string | null {
  return tunnels.get(projectId)?.url ?? null;
}

/** Stops every public tunnel (used when the app quits so nothing stays exposed). */
export function stopAllTunnels(): void {
  for (const id of [...tunnels.keys()]) stopTunnel(id);
}

export function stopTunnel(projectId: string): void {
  const t = tunnels.get(projectId);
  if (t?.child.pid != null) killProcessTree(t.child.pid, "SIGTERM");
  tunnels.delete(projectId);
}

/** Starts a public tunnel to localhost:port using cloudflared if installed, otherwise `npx localtunnel`. */
export function startTunnel(projectId: string, port: number): Promise<{ url?: string; error?: string }> {
  stopTunnel(projectId);
  const useCf = hasCloudflared();
  const command = useCf ? "cloudflared" : "npx";
  const args = useCf
    ? ["tunnel", "--url", `http://localhost:${port}`, "--no-autoupdate"]
    : ["--yes", "localtunnel", "--port", String(port)];

  return new Promise((resolve) => {
    let settled = false;
    let output = "";
    const child = spawn(resolveCommand(command), args, { shell: process.platform === "win32", stdio: ["ignore", "pipe", "pipe"] });
    const tunnel: Tunnel = { child, url: null };
    tunnels.set(projectId, tunnel);

    const finish = (r: { url?: string; error?: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (r.error) stopTunnel(projectId);
      resolve(r);
    };
    const onData = (b: Buffer) => {
      output += b.toString();
      const url = extractTunnelUrl(output);
      if (url) {
        tunnel.url = url;
        finish({ url });
      }
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.on("error", (e) => finish({ error: `Could not start tunnel: ${e.message}` }));
    child.on("exit", () => {
      if (tunnels.get(projectId) === tunnel) tunnels.delete(projectId); // never drop a newer tunnel of the same project
      finish({ error: "Tunnel exited before it was ready. Install cloudflared, or check your internet connection." });
    });
    const timer = setTimeout(() => finish({ error: "Tunnel timed out after 45s." }), 45000);
  });
}
