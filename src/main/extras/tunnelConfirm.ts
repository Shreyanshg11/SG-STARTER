import type { ShowMessageBox } from "../security/approval";

/**
 * Sharing a dev server publicly is a deliberate act. The dialog says exactly what becomes reachable, and when the
 * fallback tool is used, that it is downloaded from npm and run. Cancel is the default.
 */
export async function confirmTunnel(show: ShowMessageBox, i: { projectName: string; port: number; tool: "cloudflared" | "localtunnel" }): Promise<boolean> {
  const how = i.tool === "cloudflared" ? "cloudflared (already installed on this computer)" : "localtunnel, which will be downloaded from npm and run now (cloudflared is not installed)";
  const { response } = await show({
    type: "warning", title: "Share publicly?", message: `Create a public link to ${i.projectName} (port ${i.port})?`,
    detail: `Anyone who has the link can reach the dev server on port ${i.port} from the internet, including any pages, data and admin routes it serves. Dev servers are rarely hardened.\n\nTunnel tool: ${how}.\n\nThe link works until you press "Stop sharing" or close SG Starter.`,
    buttons: ["Cancel", "Create public link"], defaultId: 0, cancelId: 0, noLink: true,
  });
  return response === 1;
}
