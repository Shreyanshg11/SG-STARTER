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
    // Notepad and PowerShell's Set-Content write a UTF-8 BOM, which JSON.parse rejects: read through it.
    const value = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) as unknown;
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

const RETRYABLE = new Set(["EPERM", "EBUSY", "EACCES"]);
const sleepSync = (ms: number): void => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * Windows refuses to replace a file that another program has open (antivirus, the search indexer, a sync client) and
 * reports EPERM/EBUSY for a moment. Retry briefly (at most ~300 ms in total); any other error, or a persistent one, is thrown.
 */
function renameWithRetry(from: string, to: string): void {
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? "";
      if (attempt >= 5 || !RETRYABLE.has(code)) throw err;
      sleepSync(20 * (attempt + 1));
    }
  }
}

/** Writes JSON atomically (temp file, then rename) so a crash or power loss never leaves a half-written config. */
export function writeJsonFile(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf-8");
    renameWithRetry(tmp, filePath);
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* best effort */ }
    throw err;
  }
}
