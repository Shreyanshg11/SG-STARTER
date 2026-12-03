import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import type { EnvSyncItem } from "../../shared/types";
import type { ShowMessageBox } from "../security/approval";
import { canonicalPath, isInside, resolveInsideProject } from "../utils/pathKey";
import { assertNoSymlinkWithin } from "../utils/safeFs";
import { SAFE_VAR } from "./envSync";

/** Sets one variable in an env file's text: replaces that line only, or appends it. Other lines, comments and the line-ending style are kept. */
export function buildEnvLocalUpdate(existing: string | null, variable: string, value: string): { text: string; before: string | null; after: string } {
  const eol = existing?.includes("\r\n") ? "\r\n" : "\n";
  const after = `${variable}=${value}`;
  if (existing === null) return { text: `# Written by SG Starter after you approved it${eol}${after}${eol}`, before: null, after };
  const lines = existing.split(/\r?\n/);
  const re = new RegExp(`^\\s*(?:export\\s+)?${variable}\\s*=`);
  const i = lines.findIndex((l) => re.test(l));
  if (i >= 0) {
    const before = lines[i];
    lines[i] = after;
    return { text: lines.join(eol), before, after };
  }
  const body = existing.endsWith("\n") || existing === "" ? existing : existing + eol;
  return { text: `${body}${after}${eol}`, before: null, after };
}

/**
 * Persists a planned sync into <service folder>/.env.local (loaded after .env by Vite, Next.js and CRA) after the
 * user approves it in a native dialog. The renderer never chooses what is written: only a plan item that main
 * recomputed is accepted. The old file is copied outside the project first, and the write is refused if the file
 * changes while the dialog is open.
 */
export async function applyEnvSync(
  projectPath: string,
  item: EnvSyncItem,
  show: ShowMessageBox,
  backupRoot: string
): Promise<{ applied: boolean; reason?: string; file?: string }> {
  if (!SAFE_VAR.test(item.variable) || !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]):\d{1,5}(\/\S*)?$/i.test(item.value)) {
    return { applied: false, reason: "Refused: not a variable SG Starter may write." };
  }
  // resolveInsideProject returns the canonical spelling of the folder; compare it with the canonical spelling of the project
  // root, not the raw one (a link, a subst drive or Windows 8.3 names like RUNNER~1 spell the same folder differently).
  const root = canonicalPath(projectPath);
  const dir = resolveInsideProject(projectPath, item.dir);
  const file = path.join(dir, ".env.local");
  assertNoSymlinkWithin(root, file); // .env.local itself (and anything below the project root) must not be a link
  // The approved backup copy must land outside the project, never next to the code it protects.
  if (isInside(root, canonicalPath(backupRoot))) return { applied: false, reason: "Refused: the backup folder must be outside the project." };
  const read = (): string | null => (fs.existsSync(file) ? fs.readFileSync(file, "utf-8") : null);

  const shown = read();
  const upd = buildEnvLocalUpdate(shown, item.variable, item.value);
  const { response } = await show({
    type: "warning", title: "Update .env.local?", message: `Write ${item.variable} to ${path.relative(root, file) || ".env.local"}?`,
    detail: `${item.reason}.\n\nBefore: ${upd.before ?? "(not set in this file)"}\nAfter:  ${upd.after}\n\nOnly this one line changes. ${shown !== null ? "The current file is backed up outside the project first." : "The file does not exist yet and will be created."}\n\nWithout this, SG Starter still injects the value each time it starts the service, and your files stay untouched.`,
    buttons: ["Cancel", "Write to .env.local"], defaultId: 0, cancelId: 0, noLink: true,
  });
  if (response !== 1) return { applied: false, reason: "cancelled" };

  if (read() !== shown) return { applied: false, reason: "The file changed while the dialog was open. Nothing was written." };
  if (shown !== null) {
    const dest = path.join(backupRoot, crypto.createHash("sha1").update(file).digest("hex").slice(0, 12));
    fs.mkdirSync(dest, { recursive: true });
    fs.writeFileSync(path.join(dest, `.env.local.${new Date().toISOString().replace(/[:.]/g, "-")}`), shown);
  }
  fs.writeFileSync(file, upd.text, "utf-8");
  return { applied: true, file };
}
