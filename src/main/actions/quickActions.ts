import { spawn } from "node:child_process";
import { execFileSync } from "node:child_process";
import { prepareSpawn } from "../utils/platformCommand";

export interface ActionResult {
  opened: boolean;
  error?: string;
}

/**
 * Spawns a detached, fire-and-forget process (an editor, a terminal, ...).
 * spawn() doesn't throw synchronously for a missing command — it emits an
 * "error" event — so this wraps that in a promise with a short grace period
 * to distinguish "launched successfully" from "command not found".
 */
function spawnDetached(command: string, args: string[], cwd?: string): Promise<ActionResult> {
  return new Promise((resolve) => {
    let settled = false;
    try {
      // .cmd-based tools (npm, code, cursor, see resolveCommand) can't be
      // launched directly by Windows without going through a command
      // interpreter — shell: true handles that. Harmless on other platforms.
      const sp = prepareSpawn(command, args);
      const child = spawn(sp.file, sp.args, {
        cwd,
        detached: true,
        stdio: "ignore",
        shell: sp.shell,
      });

      child.once("error", (err) => {
        if (settled) return;
        settled = true;
        resolve({ opened: false, error: err.message });
      });

      // No "spawn" event on very old Node, so also resolve success shortly after
      // if no error has fired — good enough for a fire-and-forget UI action.
      setTimeout(() => {
        if (settled) return;
        settled = true;
        child.unref();
        resolve({ opened: true });
      }, 300);
    } catch (err) {
      resolve({ opened: false, error: (err as Error).message });
    }
  });
}

export async function openInEditor(editor: "code" | "cursor", projectPath: string): Promise<ActionResult> {
  return spawnDetached(editor, [projectPath]);
}

export async function openTerminal(projectPath: string): Promise<ActionResult> {
  if (process.platform === "win32") {
    // The folder is the working directory, never part of a command string: nothing for cmd.exe to quote or expand (%VAR%, &).
    return spawnDetached("cmd.exe", ["/K"], projectPath);
  }
  if (process.platform === "darwin") {
    return spawnDetached("open", ["-a", "Terminal", projectPath]);
  }

  // Linux: no single standard terminal — try common ones in order.
  const candidates = ["x-terminal-emulator", "gnome-terminal", "konsole", "xterm"];
  for (const term of candidates) {
    const result = await spawnDetached(term, [], projectPath);
    if (result.opened) return result;
  }
  return { opened: false, error: "No terminal emulator found on this system." };
}

/** Reads the git remote URL (if any) and normalizes an SSH URL to an https one for the browser. */
export function getRepoUrl(projectPath: string): string | null {
  try {
    const remote = execFileSync("git", ["config", "--get", "remote.origin.url"], {
      cwd: projectPath,
      encoding: "utf-8",
      timeout: 5000,
    }).trim();
    return normalizeGitUrlToHttps(remote);
  } catch {
    return null;
  }
}

function normalizeGitUrlToHttps(url: string): string {
  const sshMatch = url.match(/^git@([^:]+):(.+?)(\.git)?$/);
  if (sshMatch) return `https://${sshMatch[1]}/${sshMatch[2]}`;
  return url.replace(/\.git$/, "");
}
