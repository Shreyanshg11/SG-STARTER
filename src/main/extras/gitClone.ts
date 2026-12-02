import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { promisify } from "node:util";
import { globalConfigDir } from "../config/paths";

const run = promisify(execFile);

/** Accepts https/ssh/git@ URLs and `owner/repo` shorthand (→ GitHub). Returns null for anything else. */
export function normalizeGitUrl(input: string): string | null {
  const s = input.trim();
  if (!s || s.startsWith("-") || /\s/.test(s)) return null;
  if (/^[\w.-]+\/[\w.-]+$/.test(s)) return `https://github.com/${s}`;
  if (/^(https:\/\/|ssh:\/\/|git@)[^\s]+$/.test(s)) return s;
  return null;
}

export function repoNameFromUrl(url: string): string | null {
  const last = url.replace(/\/+$/, "").split(/[/:]/).pop() ?? "";
  const name = last.replace(/\.git$/, "").replace(/[^\w.-]/g, "_");
  if (!name || /^\.+$/.test(name)) return null; // "." / ".." would resolve outside the repos folder
  return name;
}

export function reposRoot(): string {
  return path.join(globalConfigDir(), "repos");
}

/** Clones into ~/.sgstarter/repos/<name>; if already cloned, pulls instead. Returns the project path. */
export async function cloneRepo(input: string, root: string = reposRoot()): Promise<string> {
  const url = normalizeGitUrl(input);
  if (!url) throw new Error("Enter a git URL (https://…, git@…) or owner/repo.");
  const name = repoNameFromUrl(url);
  if (!name) throw new Error("Could not work out the repository name from that URL.");

  const dest = path.join(root, name);
  fs.mkdirSync(root, { recursive: true });
  try {
    if (fs.existsSync(path.join(dest, ".git"))) {
      await run("git", ["pull", "--ff-only"], { cwd: dest, timeout: 120000 });
    } else {
      await run("git", ["clone", "--", url, dest], { timeout: 300000 });
    }
  } catch (err) {
    const e = err as NodeJS.ErrnoException & { stderr?: string };
    if (e.code === "ENOENT") throw new Error("git is not installed or not on PATH.");
    if (fs.existsSync(path.join(dest, ".git"))) return dest; // pull failed (local changes etc.) — still usable
    throw new Error(e.stderr?.trim().split("\n").pop() || e.message);
  }
  return dest;
}
