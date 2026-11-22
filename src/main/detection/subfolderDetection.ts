import * as fs from "node:fs";
import * as path from "node:path";
import type { DetectionResult } from "../../shared/types";
import { buildComposite } from "./composite";
import { buildProjectContext } from "./contextBuilder";
import { allDetectors } from "./detectors";

const IGNORED = new Set(["node_modules", ".git", ".venv", "venv", ".sgstarter", "dist", "build", "__pycache__", ".next", ".vscode", ".idea", "vendor", "target", "out"]);
/** Folders that only hold applications (apps/web, services/api, packages/ui). */
const CONTAINERS = ["apps", "services", "packages"];
const GENERIC = new Set(["node-script", "python-script", "docker-compose", "dockerfile"]);
const MIN_CONFIDENCE = 40;

export interface ServiceMatch {
  /** Folder relative to the project root, with "/" separators, e.g. "apps/web". */
  subfolder: string;
  result: DetectionResult;
}
export interface SubfolderOutcome {
  result: DetectionResult | null;
  /** Every runnable application found, even when they could not be combined unambiguously. */
  services: ServiceMatch[];
}

const isBackend = (r: DetectionResult) => r.ecosystem === "python" || r.ecosystem === "jvm";
/** Node frameworks that are servers rather than frontends. */
const NODE_BACKENDS = new Set(["express", "nestjs"]);

function subdirs(dir: string): string[] {
  try {
    // Dirent.isDirectory() is false for symlinks, so linked folders are never followed.
    return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".") && !IGNORED.has(e.name)).map((e) => e.name);
  } catch {
    return [];
  }
}

function detectHere(dir: string): DetectionResult | null {
  const ctx = buildProjectContext(dir);
  const best = allDetectors
    .map((d) => ({ d, r: d.detect(ctx) }))
    .filter((x): x is { d: (typeof allDetectors)[number]; r: DetectionResult } => x.r !== null && !GENERIC.has(x.r.frameworkId) && x.r.tier !== "tier3")
    .sort((a, b) => b.r.confidence - a.r.confidence || b.d.priority - a.d.priority)[0];
  // A folder only counts as an application when it can really be started: libraries that merely depend on react+vite are skipped.
  return best && best.r.runnable && best.r.hasStartScript !== false && best.r.confidence >= MIN_CONFIDENCE ? best.r : null;
}

/** Runnable applications in immediate subfolders and inside apps/, services/, packages/. */
export function scanServices(projectPath: string): ServiceMatch[] {
  const targets: string[] = [];
  for (const name of subdirs(projectPath)) {
    targets.push(name);
    if (CONTAINERS.includes(name)) for (const child of subdirs(path.join(projectPath, name))) targets.push(`${name}/${child}`);
  }
  const found: ServiceMatch[] = [];
  for (const rel of targets) {
    const result = detectHere(path.join(projectPath, ...rel.split("/")));
    if (result) found.push({ subfolder: rel, result });
  }
  // An application folder wins over anything nested inside it (no duplicate registrations of the same code).
  return found.filter((m) => !found.some((o) => o !== m && m.subfolder.startsWith(`${o.subfolder}/`)));
}

/**
 * Fallback when the folder itself holds no application. Exactly one Node service and exactly one Python/JVM service
 * (or, failing that, exactly one Node frontend and one Node backend such as client/ + server/) become one composite
 * project, each command running in its own folder. Anything more ambiguous is not guessed; the candidates are
 * returned so the user can add the right sub-folder directly.
 */
export function detectSubfolders(projectPath: string): SubfolderOutcome {
  const services = scanServices(projectPath);
  const node = services.filter((s) => s.result.ecosystem === "node");
  const back = services.filter((s) => isBackend(s.result));
  const pair = (a: ServiceMatch, b: ServiceMatch): SubfolderOutcome => ({
    result: buildComposite([{ result: a.result, cwd: a.subfolder }, { result: b.result, cwd: b.subfolder }]), services,
  });
  if (node.length === 1 && back.length === 1) return pair(node[0], back[0]);
  const nodeFront = node.filter((s) => !NODE_BACKENDS.has(s.result.frameworkId));
  const nodeBack = node.filter((s) => NODE_BACKENDS.has(s.result.frameworkId));
  if (back.length === 0 && nodeFront.length === 1 && nodeBack.length === 1) return pair(nodeFront[0], nodeBack[0]);
  return { result: null, services };
}

export function detectSubfolderComposite(projectPath: string): DetectionResult | null {
  return detectSubfolders(projectPath).result;
}
