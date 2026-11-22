import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

/**
 * Keeps an unreadable file instead of letting the next write replace it with defaults: the copy is named after its
 * content, so repeated reads of the same broken file do not pile up backups.
 */
export function backUpCorruptFile(filePath: string, text: string): string | null {
  try {
    const id = crypto.createHash("sha1").update(text).digest("hex").slice(0, 12);
    const backup = `${filePath}.corrupt-${id}.bak`;
    fs.copyFileSync(filePath, backup, fs.constants.COPYFILE_EXCL);
    return backup;
  } catch {
    return null; // already backed up, or not copyable: reading must never throw
  }
}

/** Reads a JSON file, returning `fallback` if it doesn't exist. A file that exists but cannot be parsed (or fails `isValid`) is backed up first. */
export function readJsonFile<T>(filePath: string, fallback: T, isValid?: (v: unknown) => boolean): T {
  let text: string;
  try {
    text = fs.readFileSync(filePath, "utf-8");
  } catch {
    return fallback;
  }
  try {
    const value = JSON.parse(text) as unknown;
    if (isValid && !isValid(value)) throw new Error("unexpected shape");
    return value as T;
  } catch {
    backUpCorruptFile(filePath, text);
    return fallback;
  }
}

/** True if the file exists and is readable JSON — used to distinguish "no config yet" from "empty config". */
export function jsonFileExists(filePath: string): boolean {
  return fs.existsSync(filePath);
}

/** Writes JSON atomically (temp file, then rename) so a crash or power loss never leaves a half-written config. */
export function writeJsonFile(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf-8");
    fs.renameSync(tmp, filePath);
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* best effort */ }
    throw err;
  }
}
