import AdmZip from "adm-zip";
import * as fs from "node:fs";
import * as path from "node:path";
import { globalConfigDir } from "../config/paths";

const MARKER = ".sgstarter-zip.json";
// Never overwritten from the zip: these hold local state (installs, venvs, our own config/logs).
const SKIP_TOP_LEVEL = new Set(["node_modules", ".sgstarter", "__MACOSX", ".venv", "venv", "__pycache__"]);

export function extractionRoot(): string {
  return path.join(globalConfigDir(), "extracted");
}

export function isZipPath(p: string): boolean {
  return p.toLowerCase().endsWith(".zip");
}

/** If the folder holds exactly one directory and nothing else (typical "project/" wrapper inside a zip), return that directory. */
function unwrapSingleFolder(dir: string): string {
  const entries = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.name !== MARKER && !SKIP_TOP_LEVEL.has(e.name));
  if (entries.length === 1 && entries[0].isDirectory()) return path.join(dir, entries[0].name);
  return dir;
}

/**
 * Extracts a project .zip into ~/.sgstarter/extracted/<zip-name>/ and returns the project root.
 * Re-adding the same, unchanged zip skips extraction. A changed zip is extracted over the
 * old folder, so node_modules / venv / .sgstarter config from earlier runs are kept.
 */
export function extractProjectZip(zipPath: string, destRoot: string = extractionRoot()): string {
  const stat = fs.statSync(zipPath);
  const name = path.basename(zipPath, path.extname(zipPath)).replace(/[^\w.-]+/g, "_") || "project";
  const dest = path.join(destRoot, name);
  const markerPath = path.join(dest, MARKER);
  const signature = { size: stat.size, mtimeMs: Math.floor(stat.mtimeMs) };

  if (fs.existsSync(markerPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(markerPath, "utf-8"));
      if (prev.size === signature.size && prev.mtimeMs === signature.mtimeMs) return unwrapSingleFolder(dest);
    } catch {
      /* corrupt marker — just re-extract */
    }
  }

  fs.mkdirSync(dest, { recursive: true });
  const resolvedDest = path.resolve(dest);
  const zip = new AdmZip(zipPath);

  for (const entry of zip.getEntries()) {
    const parts = entry.entryName.split(/[\\/]+/).filter(Boolean);
    if (parts.length === 0) continue;
    // Skip junk at the zip root, and also inside a single wrapper folder (e.g. sg-starter/node_modules).
    if (SKIP_TOP_LEVEL.has(parts[0]) || (parts.length > 1 && SKIP_TOP_LEVEL.has(parts[1]))) continue;

    const target = path.resolve(dest, ...parts);
    // zip-slip guard: never write outside the destination folder
    if (target !== resolvedDest && !target.startsWith(resolvedDest + path.sep)) continue;

    if (entry.isDirectory) {
      fs.mkdirSync(target, { recursive: true });
    } else {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, entry.getData());
    }
  }

  fs.writeFileSync(markerPath, JSON.stringify(signature), "utf-8");
  return unwrapSingleFolder(dest);
}
