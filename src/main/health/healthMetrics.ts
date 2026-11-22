import { execFileSync } from "node:child_process";
import { readProcessTable, treeUsage } from "../process/processTable";
import * as fs from "node:fs";
import * as path from "node:path";

export interface ProcessResourceUsage {
  /** null where the platform cannot report it (Windows): shown as "n/a" rather than a misleading 0 */
  cpuPercent: number | null;
  memoryMB: number;
}

/** CPU%/RAM across the full process tree of each PID (a launcher such as npm is not the server it starts). */
export function getProcessResourceUsage(pids: number[]): ProcessResourceUsage | null {
  if (pids.length === 0) return null;
  const rows = readProcessTable();
  if (rows.length === 0) return null;
  const { cpuPercent, memoryMB, pids: tree } = treeUsage(rows, pids);
  return tree.length === 0 ? null : { cpuPercent, memoryMB };
}

export function getProjectDirectorySizeMB(projectPath: string): number | null {
  try {
    if (process.platform === "win32") {
      return Math.round(getDirSizeBytesRecursive(projectPath) / 1024 / 1024);
    }
    const output = execFileSync("du", ["-sk", projectPath], { encoding: "utf-8" });
    const kb = parseInt(output.split("\t")[0], 10);
    return Number.isFinite(kb) ? Math.round(kb / 1024) : null;
  } catch {
    return null;
  }
}

function getDirSizeBytesRecursive(dirPath: string): number {
  let total = 0;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      total += getDirSizeBytesRecursive(fullPath);
    } else {
      try {
        total += fs.statSync(fullPath).size;
      } catch {
        // File may have been deleted between readdir and stat — skip it.
      }
    }
  }
  return total;
}

export interface DiskSpace {
  totalGB: number;
  freeGB: number;
  usedGB: number;
}

/** Free/used/total space on the drive containing the given path. */
export function getDiskSpace(anyPathOnDrive: string): DiskSpace | null {
  try {
    if (process.platform === "win32") {
      const drive = path.parse(anyPathOnDrive).root.replace(/\\$/, "");
      const output = execFileSync(
        "wmic",
        ["logicaldisk", "where", `DeviceID='${drive}'`, "get", "Size,FreeSpace"],
        { encoding: "utf-8" }
      );
      const dataLine = output
        .trim()
        .split("\n")
        .filter(Boolean)[1]
        ?.trim()
        .split(/\s+/);
      if (!dataLine) return null;
      const [freeBytes, sizeBytes] = dataLine.map(Number);
      const totalGB = sizeBytes / 1024 ** 3;
      const freeGB = freeBytes / 1024 ** 3;
      return { totalGB: round1(totalGB), freeGB: round1(freeGB), usedGB: round1(totalGB - freeGB) };
    }

    const output = execFileSync("df", ["-k", anyPathOnDrive], { encoding: "utf-8" });
    const lastLine = output.trim().split("\n").pop() ?? "";
    const columns = lastLine.trim().split(/\s+/); // Filesystem 1K-blocks Used Available Use% Mounted
    const totalKB = Number(columns[1]);
    const usedKB = Number(columns[2]);
    const freeKB = Number(columns[3]);
    return {
      totalGB: round1(totalKB / 1024 / 1024),
      freeGB: round1(freeKB / 1024 / 1024),
      usedGB: round1(usedKB / 1024 / 1024),
    };
  } catch {
    return null;
  }
}

export interface DependencyCounts {
  npm: number | null;
  python: number | null;
}

export function getDependencyCounts(projectPath: string): DependencyCounts {
  let npm: number | null = null;
  let python: number | null = null;

  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(projectPath, "package.json"), "utf-8"));
    const deps = Object.keys(pkg.dependencies ?? {}).length;
    const devDeps = Object.keys(pkg.devDependencies ?? {}).length;
    npm = deps + devDeps;
  } catch {
    // No package.json — not an npm project, leave as null.
  }

  try {
    const text = fs.readFileSync(path.join(projectPath, "requirements.txt"), "utf-8");
    python = text.split("\n").filter((line) => line.trim() && !line.trim().startsWith("#")).length;
  } catch {
    // No requirements.txt.
  }

  return { npm, python };
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
