import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import type { ProjectConfig, StartCommand } from "../../shared/types";
import { canonicalPath, isInside } from "../utils/pathKey";

type Runnable = Pick<ProjectConfig, "projectPath" | "startCommands" | "installSteps">;

const LIFECYCLE = ["preinstall", "install", "postinstall", "prepublish", "preprepare", "prepare", "postprepare"];
const NODE_PMS = new Set(["npm", "npx", "yarn", "pnpm", "bun"]);
const INSTALL_VERBS = new Set(["install", "i", "ci", "add", "update", "up", "upgrade"]);
const BUILTIN_RUN = new Set(["start", "test", "stop", "restart"]);
const JVM_FILES = ["pom.xml", "build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts", "gradle.properties"];
const DOCKER_FILES = ["docker-compose.yml", "docker-compose.yaml", "compose.yml", "compose.yaml", "Dockerfile"];
/** Created by install steps the user already approved; hashing them would revoke trust right after every install. */
const GENERATED_DIRS = /(^|[\\/])(\.venv|venv|node_modules)([\\/]|$)/;
const MAX_HASH_BYTES = 5 * 1024 * 1024;

const NODE_MANIFESTS = [
  "package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "yarn.lock", "bun.lock", "bun.lockb",
  ".npmrc", ".yarnrc", ".yarnrc.yml", ".pnpmfile.cjs", ".pnpmfile.mjs", "bunfig.toml",
];
/** Other ecosystems SG Starter can generate commands for (PHP, Ruby, Go, Rust, .NET, JVM). */
const OTHER_MANIFESTS = [
  "composer.json", "composer.lock", "Gemfile", "Gemfile.lock", "go.mod", "go.sum", "go.work", "Cargo.toml", "Cargo.lock", "rust-toolchain.toml",
  "global.json", "NuGet.config", "nuget.config", "Directory.Packages.props", "Directory.Build.props", "packages.lock.json",
  "pom.xml", "build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts", "gradle.properties",
];
const PY_MANIFESTS = [
  "pyproject.toml", "setup.py", "setup.cfg", "poetry.lock", "uv.lock", "pdm.lock", "Pipfile", "Pipfile.lock",
  "requirements.txt", "constraints.txt", "pip.conf",
];
const COMPOSE_FILES = ["docker-compose.yml", "docker-compose.yaml", "compose.yml", "compose.yaml"];
/** package.json fields that change what gets installed or how. (Scripts are tracked separately, per command.) */
const DEP_FIELDS = [
  "dependencies", "devDependencies", "optionalDependencies", "peerDependencies", "peerDependenciesMeta",
  "bundledDependencies", "bundleDependencies", "overrides", "resolutions", "pnpm", "workspaces", "packageManager",
];
const HASH_CACHE_MIN = 256 * 1024;
const HASH_MAX = 64 * 1024 * 1024;
const hashCache = new Map<string, string>();

export interface ExecDetails {
  commands: unknown[];
  /** package.json script bodies the commands will run, e.g. "frontend/package.json#dev" -> "vite" */
  scripts: Record<string, string>;
  /** content hashes of project files the commands execute or build from */
  files: Record<string, string>;
  /** dependency manifests, lockfiles and build definitions (package.json deps, lockfiles, requirements, Dockerfile, ...) */
  manifests: Record<string, string>;
}

const sha = (b: Buffer | string): string => crypto.createHash("sha256").update(b).digest("hex");
const sortKeys = <T,>(o: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));

function readJson(file: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(fs.readFileSync(file, "utf-8"));
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function hashFile(file: string): string | null {
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return null;
    const fd = fs.openSync(file, "r");
    try {
      const buf = Buffer.alloc(Math.min(st.size, MAX_HASH_BYTES));
      fs.readSync(fd, buf, 0, buf.length, 0);
      return `${sha(buf)}:${st.size}`;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

/** Hash of the whole file. Big lockfiles are cached by (path, mtime, size) so listing projects stays cheap. */
function hashWhole(file: string): string | null {
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return null;
    if (st.size > HASH_MAX) return `big:${st.size}:${Math.floor(st.mtimeMs)}`;
    const cacheKey = `${file}|${st.mtimeMs}|${st.size}`;
    if (st.size >= HASH_CACHE_MIN && hashCache.has(cacheKey)) return hashCache.get(cacheKey)!;
    const h = sha(fs.readFileSync(file));
    if (st.size >= HASH_CACHE_MIN) hashCache.set(cacheKey, h);
    return h;
  } catch {
    return null;
  }
}

const stable = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(stable) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, stable(x)])) : v;

/** requirements.txt-style includes (`-r`, `-c`), resolved relative to the including file, inside the project only. */
function requirementIncludes(realRoot: string, file: string, out: Set<string>, depth = 0): void {
  if (depth > 3 || out.has(file)) return;
  let text: string;
  try {
    text = fs.readFileSync(file, "utf-8");
  } catch {
    return;
  }
  out.add(file);
  for (const m of text.matchAll(/^\s*(?:-r|--requirement|-c|--constraint)[\s=]+([^\s#]+)/gim)) {
    const next = canonicalPath(path.resolve(path.dirname(file), m[1]));
    if (isInside(realRoot, next)) requirementIncludes(realRoot, next, out, depth + 1);
  }
}

function collectManifests(config: Runnable): Record<string, string> {
  const root = path.resolve(config.projectPath);
  const realRoot = canonicalPath(root);
  const all = [...config.installSteps, ...config.startCommands] as StartCommand[];
  const dirs = new Set<string>([realRoot]);
  for (const c of all) {
    const abs = canonicalPath(path.resolve(root, c.cwd ?? "."));
    if (isInside(realRoot, abs)) dirs.add(abs);
  }
  const out: Record<string, string> = {};
  const key = (abs: string) => path.relative(realRoot, abs).split(path.sep).join("/");
  const add = (abs: string, label = key(abs)): void => {
    const h = hashWhole(abs);
    if (h) out[label] = h;
  };

  for (const dir of dirs) {
    [...NODE_MANIFESTS, ...PY_MANIFESTS, ...OTHER_MANIFESTS, ...COMPOSE_FILES].forEach((n) => add(path.join(dir, n)));
    try {
      for (const e of fs.readdirSync(dir)) if (/\.(csproj|fsproj|vbproj|sln|slnx)$/i.test(e)) add(path.join(dir, e));
    } catch { /* unreadable */ }

    const pkg = readJson(path.join(dir, "package.json"));
    if (pkg) out[`${key(path.join(dir, "package.json"))}#dependencies`] = sha(JSON.stringify(stable(Object.fromEntries(DEP_FIELDS.filter((f) => f in pkg).map((f) => [f, pkg[f]])))));

    // Yarn Berry ships its own executable release and plugins inside the repo.
    for (const sub of [".yarn/releases", ".yarn/plugins"]) {
      try {
        for (const e of fs.readdirSync(path.join(dir, sub), { withFileTypes: true })) if (e.isFile()) add(path.join(dir, sub, e.name));
      } catch { /* none */ }
    }

    // Python: requirements.txt, files it includes, and any `-r X` named by a command running in this folder.
    const reqs = new Set<string>();
    requirementIncludes(realRoot, path.join(dir, "requirements.txt"), reqs);
    for (const c of all) {
      if (canonicalPath(path.resolve(root, c.cwd ?? ".")) !== dir) continue;
      c.args.forEach((a, i) => {
        if (a === "-r" || a === "-c") requirementIncludes(realRoot, canonicalPath(path.resolve(dir, c.args[i + 1] ?? "")), reqs);
      });
    }
    reqs.forEach((f) => add(f));

    // Docker: every Dockerfile here, plus the Dockerfiles/contexts a compose file points at.
    try {
      for (const e of fs.readdirSync(dir)) if (/^Dockerfile(\..+)?$/i.test(e) || /\.dockerfile$/i.test(e)) add(path.join(dir, e));
    } catch { /* unreadable */ }
    for (const cf of COMPOSE_FILES) {
      let text = "";
      try {
        text = fs.readFileSync(path.join(dir, cf), "utf-8");
      } catch { continue; }
      const contexts = [...text.matchAll(/^\s*context:\s*["']?([^\s"'#]+)/gim)].map((m) => m[1]);
      const shorthand = [...text.matchAll(/^\s*build:\s*["']?([^\s"'#{][^\s"'#]*)/gim)].map((m) => m[1]);
      for (const ctx of [...contexts, ...shorthand]) {
        const base = canonicalPath(path.resolve(dir, ctx));
        if (isInside(realRoot, base)) add(path.join(base, "Dockerfile"));
      }
      for (const m of text.matchAll(/^\s*dockerfile:\s*["']?([^\s"'#]+)/gim)) {
        for (const base of [dir, ...contexts.map((c) => path.resolve(dir, c))]) {
          const f = canonicalPath(path.resolve(base, m[1]));
          if (isInside(realRoot, f)) add(f);
        }
      }
    }
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

const baseName = (command: string): string => path.basename(command).toLowerCase().replace(/\.(cmd|bat|exe)$/, "");

export function collectExecDetails(config: Runnable): ExecDetails {
  const root = path.resolve(config.projectPath);
  const realRoot = canonicalPath(root);
  const scripts: Record<string, string> = {};
  const files: Record<string, string> = {};
  const all = [...config.installSteps, ...config.startCommands] as StartCommand[];

  const addFile = (abs: string): boolean => {
    const real = canonicalPath(abs);
    if (!isInside(realRoot, real) || GENERATED_DIRS.test(path.relative(realRoot, real))) return false;
    const h = hashFile(real);
    if (!h) return false;
    files[path.relative(realRoot, real).split(path.sep).join("/")] = h;
    return true;
  };

  /** A token may name a file ("manage.py", "./mvnw", "-r requirements.txt") or a python module ("app", "app.main:app"). */
  const addToken = (cwdAbs: string, token: string): void => {
    if (!token || token.startsWith("-") || token.includes("://")) return;
    if (addFile(path.resolve(cwdAbs, token))) return;
    if (/^[A-Za-z_][\w.]*(:\w+)?$/.test(token)) addFile(path.resolve(cwdAbs, `${token.split(":")[0].replace(/\./g, "/")}.py`));
  };

  for (const cmd of all) {
    const cwdAbs = path.resolve(root, cmd.cwd ?? ".");
    const base = baseName(cmd.command);
    addToken(cwdAbs, cmd.command);
    for (const a of cmd.args) addToken(cwdAbs, a);

    if (["mvn", "mvnw", "gradle", "gradlew"].includes(base)) JVM_FILES.forEach((f) => addFile(path.join(cwdAbs, f)));
    if (base === "docker") DOCKER_FILES.forEach((f) => addFile(path.join(cwdAbs, f)));

    if (NODE_PMS.has(base) && base !== "npx") {
      const pkg = readJson(path.join(cwdAbs, "package.json"));
      const defined = pkg && pkg.scripts && typeof pkg.scripts === "object" ? (pkg.scripts as Record<string, unknown>) : {};
      const rel = path.relative(realRoot, canonicalPath(cwdAbs)).split(path.sep).join("/");
      const key = (n: string) => `${rel ? rel + "/" : ""}package.json#${n}`;
      const [a0, a1] = cmd.args;
      const record = (n: string) => {
        const body = typeof defined[n] === "string" ? (defined[n] as string) : null;
        scripts[key(n)] = body ?? "<absent>";
        // A script body usually calls local files too ("node scripts/dev.js").
        if (body) body.split(/[\s&|;()"']+/).slice(0, 40).forEach((t) => addToken(cwdAbs, t));
      };
      if ((a0 === undefined && base === "yarn") || (a0 !== undefined && INSTALL_VERBS.has(a0))) {
        for (const n of LIFECYCLE) if (typeof defined[n] === "string") record(n);
      } else {
        const script = base === "npm" ? (["run", "run-script", "rum", "urn"].includes(a0) ? a1 : BUILTIN_RUN.has(a0) ? a0 : undefined) : a0 === "run" ? a1 : a0;
        if (script) for (const n of [`pre${script}`, script, `post${script}`]) record(n);
      }
    }
  }

  const commands = all.map((c) => [c.id, c.command, c.args, c.cwd ?? ".", Object.entries(c.env ?? {}).sort(), c.stopCommand ?? null]);
  return { commands, scripts: sortKeys(scripts), files: sortKeys(files), manifests: collectManifests(config) };
}

/**
 * Approval covers two independent hashes:
 *  - core: each command (executable, args, cwd, env, stop command, order), the package.json scripts those
 *    commands invoke (incl. install lifecycle hooks), and the local files they execute or build from.
 *  - manifests: dependency manifests, lockfiles, package-manager config and build definitions
 *    (package.json dependency fields, npm/pnpm/yarn/bun lockfiles and config, requirements files and their includes,
 *    pyproject/setup.py/setup.cfg, Pipfile(.lock), poetry/uv/pdm locks, Dockerfiles and compose build references).
 * Manifests are kept separate because running an approved install legitimately rewrites lockfiles; see
 * rebaselineManifests() in trust.ts. Anything else changing, from any other source, asks for a fresh review.
 */
export function coreFingerprint(config: Runnable): string {
  const d = collectExecDetails(config);
  return sha(JSON.stringify({ commands: d.commands, scripts: d.scripts, files: d.files }));
}
export function manifestsFingerprint(config: Runnable): string {
  return sha(JSON.stringify(collectExecDetails(config).manifests));
}
/** Combined hash (used by tests and for "did anything change" checks). */
export function commandsFingerprint(config: Runnable): string {
  const d = collectExecDetails(config);
  return sha(JSON.stringify({ commands: d.commands, scripts: d.scripts, files: d.files, manifests: d.manifests }));
}
