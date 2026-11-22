import * as fs from "node:fs";
import * as path from "node:path";

/**
 * Throws if any component of `file` below `root` is a symbolic link (or Windows junction).
 * Project folders are untrusted: a repo can ship `.env -> ~/.ssh/id_rsa` or `.sgstarter -> /somewhere`.
 * `root` itself may be a link (the user chose that folder); only what lies beneath it is checked.
 */
export function assertNoSymlinkWithin(root: string, file: string): void {
  const base = path.resolve(root);
  const rel = path.relative(base, path.resolve(file));
  if (rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel)) throw new Error("Path is outside the project.");
  let current = base;
  for (const part of rel.split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    let st: fs.Stats;
    try {
      st = fs.lstatSync(current);
    } catch {
      return; // does not exist yet — nothing further down can be a link
    }
    if (st.isSymbolicLink()) throw new Error(`Refusing to follow a symbolic link inside the project: ${part}`);
  }
}
