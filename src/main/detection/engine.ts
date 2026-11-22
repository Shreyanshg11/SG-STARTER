import type { DetectionResult } from "../../shared/types";
import { buildComposite } from "./composite";
import { buildProjectContext } from "./contextBuilder";
import { allDetectors } from "./detectors";
import { detectSubfolders, type ServiceMatch } from "./subfolderDetection";

/** Weak fallbacks: only used when no real framework matches, and never block monorepo subfolder detection. */
const GENERIC = new Set(["node-script", "python-script", "docker-compose", "dockerfile"]);
/** Below this a detector's evidence is too thin to claim a framework. */
const MIN_CONFIDENCE = 40;
/** Two same-ecosystem candidates closer than this are reported as conflicting signals. */
const CONFLICT_MARGIN = 10;

export interface DetectionOutcome {
  result: DetectionResult | null;
  /** All raw matches, strongest first, for the "why was this detected" view. */
  candidates: DetectionResult[];
  /** Applications found in subfolders when the root itself held none. */
  services?: ServiceMatch[];
}

const isBackend = (r: DetectionResult) => r.ecosystem === "python" || r.ecosystem === "jvm";

/**
 * Runs every detector and returns the best explained result.
 *  - Each detector scores evidence (dependencies, config files, scripts, entry points); folder names never count.
 *  - A Node frontend and a Python/JVM backend in the same folder are combined into one project.
 *  - Close scores inside one ecosystem produce a "conflicting signals" warning on the winner.
 *  - If the folder holds no application, subfolders (frontend/, apps/web, services/api, ...) are scanned.
 */
export function runDetection(projectPath: string): DetectionOutcome {
  const ctx = buildProjectContext(projectPath);
  const priority = new Map(allDetectors.map((d) => [d.id, d.priority]));

  const candidates = allDetectors
    .map((d) => d.detect(ctx))
    .filter((r): r is DetectionResult => r !== null && (GENERIC.has(r.frameworkId) || r.tier === "tier3" || r.confidence >= MIN_CONFIDENCE))
    .sort((a, b) => b.confidence - a.confidence || (priority.get(b.frameworkId) ?? 0) - (priority.get(a.frameworkId) ?? 0) || a.frameworkId.localeCompare(b.frameworkId));

  const strong = candidates.filter((c) => !GENERIC.has(c.frameworkId) && c.tier !== "tier3");

  if (strong.length === 0) {
    const sub = detectSubfolders(projectPath);
    if (sub.result) return { result: sub.result, candidates: strong, services: sub.services };
    if (sub.services.length > 0) return { result: null, candidates: strong, services: sub.services };
    return { result: candidates[0] ?? null, candidates };
  }

  const js = strong.find((c) => c.ecosystem === "node");
  const back = strong.find(isBackend);
  if (js && back && js.frameworkId !== back.frameworkId) {
    return { result: buildComposite([{ result: js }, { result: back }]), candidates };
  }

  const best = strong[0];
  const rival = strong.find((c) => c !== best && c.ecosystem === best.ecosystem && c.frameworkId !== best.frameworkId);
  if (rival && best.confidence - rival.confidence < CONFLICT_MARGIN && rival.confidence >= 50) {
    best.warnings.push(`Conflicting signals: ${best.displayName} (${best.confidence}) vs ${rival.displayName} (${rival.confidence}). Using ${best.displayName}; check the detected commands.`);
  }
  return { result: best, candidates };
}
