import AdmZip from "adm-zip";
import * as fs from "node:fs";
import * as path from "node:path";

const EXCLUDE_DIRS = new Set(["node_modules", ".git", ".sgstarter", ".venv", "venv", "__pycache__", ".next", ".turbo"]);

/** `.env` and `.env.local`-style files hold secrets and are left out; `.env.example` style files are kept. */
function isSecretEnv(name: string): boolean {
  return /^\.env(\..+)?$/.test(name) && !/\.(example|sample|template)$/.test(name);
}

/** Writes a clean copy of the project (no installs, venvs, git history or secrets) to `outFile`. */
export function exportProjectZip(projectPath: string, outFile: string): { files: number } {
  const zip = new AdmZip();
  let files = 0;
  const root = path.resolve(projectPath);
  const resolvedOut = path.resolve(outFile);

  const walk = (dir: string): void => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) {
        if (!EXCLUDE_DIRS.has(e.name)) walk(abs);
      } else if (e.isFile()) {
        if (isSecretEnv(e.name) || e.name === ".DS_Store" || path.resolve(abs) === resolvedOut) continue;
        zip.addFile(path.relative(root, abs).split(path.sep).join("/"), fs.readFileSync(abs));
        files++;
      }
    }
  };
  walk(root);
  zip.writeZip(outFile);
  return { files };
}
