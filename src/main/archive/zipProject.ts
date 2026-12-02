import AdmZip from "adm-zip";
import * as fs from "node:fs";
import * as path from "node:path";
import { globalConfigDir } from "../config/paths";

const MARKER = ".sgstarter-zip.json";
// Never overwritten from the zip: these hold local state (installs, venvs, our own config/logs).
const SKIP_TOP_LEVEL = new Set(["node_modules", ".sgstarter", "__MACOSX", ".venv", "venv", "__pycache__"]);

/** A project zip is user-supplied: cap what it may unpack to (zip bombs fill the disk or memory). node_modules etc. are skipped and not counted. */
export const DEFAULT_ZIP_LIMITS = { maxEntries: 50_000, maxTotalBytes: 2 * 1024 ** 3, maxEntryBytes: 512 * 1024 ** 2 };
export type ZipLimits = typeof DEFAULT_ZIP_LIMITS;

const WINDOWS_DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/** Names Windows cannot store safely: alternate data streams and drive letters (":"), reserved characters, device names, trailing dot/space. Such entries are skipped, like zip-slip entries. */
export function isUnsafeEntryName(parts: string[], platform: NodeJS.Platform = process.platform): boolean {
  if (platform !== "win32") return false;
  return parts.some((p) => /[:<>"|?*\u0000-\u001f]/.test(p) || WINDOWS_DEVICE.test(p) || /[. ]$/.test(p));
}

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
export function extractProjectZip(zipPath: string, destRoot: string = extractionRoot(), limits: ZipLimits = DEFAULT_ZIP_LIMITS): string {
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

  const zip = new AdmZip(zipPath);
  const resolvedDest = path.resolve(dest);
  const wanted = (entryName: string): string[] | null => {
    const parts = entryName.split(/[\\/]+/).filter(Boolean);
    if (parts.length === 0) return null;
    // Skip junk at the zip root, and also inside a single wrapper folder (e.g. sg-starter/node_modules).
    if (SKIP_TOP_LEVEL.has(parts[0]) || (parts.length > 1 && SKIP_TOP_LEVEL.has(parts[1]))) return null;
    if (isUnsafeEntryName(parts)) return null;
    return parts;
  };

  // Check the declared sizes BEFORE writing anything, so a refused zip leaves nothing behind.
  let count = 0;
  let declared = 0;
  for (const entry of zip.getEntries()) {
    if (!wanted(entry.entryName) || entry.isDirectory) continue;
    count++;
    declared += entry.header.size;
    if (entry.header.size > limits.maxEntryBytes) throw new Error(`The zip holds a file larger than ${Math.round(limits.maxEntryBytes / 1024 ** 2)} MB and was not extracted.`);
  }
  if (count > limits.maxEntries) throw new Error(`The zip holds more than ${limits.maxEntries} files and was not extracted.`);
  if (declared > limits.maxTotalBytes) throw new Error(`The zip would unpack to more than ${Math.round(limits.maxTotalBytes / 1024 ** 2)} MB and was not extracted.`);

  fs.mkdirSync(dest, { recursive: true });
  let written = 0; // real bytes, in case the declared sizes lie

  for (const entry of zip.getEntries()) {
    const parts = wanted(entry.entryName);
    if (!parts) continue;

    const target = path.resolve(dest, ...parts);
    // zip-slip guard: never write outside the destination folder
    if (target !== resolvedDest && !target.startsWith(resolvedDest + path.sep)) continue;

    if (entry.isDirectory) {
      fs.mkdirSync(target, { recursive: true });
    } else {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const data = entry.getData();
      written += data.length;
      if (data.length > limits.maxEntryBytes || written > limits.maxTotalBytes) throw new Error("The zip unpacked to more than its declared size and was stopped.");
      fs.writeFileSync(target, data);
    }
  }

  fs.writeFileSync(markerPath, JSON.stringify(signature), "utf-8");
  return unwrapSingleFolder(dest);
}
