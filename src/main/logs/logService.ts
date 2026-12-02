import * as fs from "node:fs";
import * as path from "node:path";
import { stripAnsi } from "../../shared/ansi";
import type { LogEvent } from "../../shared/types";
import { projectLogsDir } from "../config/paths";
import { assertNoSymlinkWithin } from "../utils/safeFs";

/**
 * Every process's stdout/stderr is persisted to its own file
 * (.sgstarter/logs/<commandId>.log) so logs survive across app restarts and
 * can be searched/downloaded. "system" stream events (start/stop/exit
 * notices, from any command) are aggregated into a shared system.log so
 * there's one place to see the operational timeline for a project.
 */

function logFilePath(projectPath: string, bucket: string): string {
  const safeBucket = bucket.replace(/[^a-zA-Z0-9_-]/g, "_");
  return path.join(projectLogsDir(projectPath), `${safeBucket}.log`);
}

function bucketFor(log: LogEvent): string {
  return log.stream === "system" ? "system" : log.commandId;
}

/** One log file never grows past this: at the cap it becomes <name>.log.1 (replacing the previous one) and a new file starts. */
export const MAX_LOG_BYTES = 5 * 1024 * 1024;

export function appendLog(projectPath: string, log: LogEvent): void {
  const bucket = bucketFor(log);
  const filePath = logFilePath(projectPath, bucket);
  try {
    assertNoSymlinkWithin(projectPath, filePath);
  } catch {
    return; // logs dir is a symlink: skip persisting rather than write outside the project
  }
  const prefix = log.stream === "system" ? `[${log.commandId}] ` : "";
  const line = `${log.timestamp} ${prefix}${stripAnsi(log.chunk).replace(/\s+$/, "")}\n`;

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  try {
    if (fs.statSync(filePath).size + line.length > MAX_LOG_BYTES) fs.renameSync(filePath, `${filePath}.1`);
  } catch { /* no file yet */ }
  fs.appendFileSync(filePath, line, "utf-8");
}

export interface ReadLogOptions {
  /** Case-insensitive substring filter. */
  search?: string;
  /** Only return the last N matching lines (after filtering). Default: all. */
  limit?: number;
}

export function readLog(projectPath: string, bucket: string, options: ReadLogOptions = {}): string[] {
  const filePath = logFilePath(projectPath, bucket);
  if (!fs.existsSync(filePath)) return [];

  const raw = fs.readFileSync(filePath, "utf-8");
  let lines = raw.split("\n").filter((l) => l.length > 0);

  if (options.search) {
    const query = options.search.toLowerCase();
    lines = lines.filter((l) => l.toLowerCase().includes(query));
  }

  if (options.limit && lines.length > options.limit) {
    lines = lines.slice(-options.limit);
  }

  return lines;
}

export function listLogBuckets(projectPath: string): string[] {
  const dir = projectLogsDir(projectPath);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".log"))
    .map((f) => f.replace(/\.log$/, ""));
}
