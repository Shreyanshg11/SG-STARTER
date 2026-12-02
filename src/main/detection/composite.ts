import type { DetectionResult, InstallStep, ProjectContext, StartCommand, SupportTier } from "../../shared/types";

const TIER_RANK: Record<SupportTier, number> = { tier1: 0, tier2: 1, tier3: 2 };

/**
 * Combines several detections (e.g. React + FastAPI) into one project that starts all of them.
 * Parts found in a subfolder carry that folder as the working directory of each of their commands.
 */
export function buildComposite(parts: { result: DetectionResult; cwd?: string }[]): DetectionResult {
  const withCwd = <T extends InstallStep | StartCommand>(step: T, cwd?: string): T => (cwd ? { ...step, cwd } : step);
  const results = parts.map((p) => p.result);
  const label = (r: DetectionResult) => r.displayName;
  return {
    frameworkId: results.map((r) => r.frameworkId).join("+"),
    displayName: results.map(label).join(" + "),
    confidence: Math.min(99, Math.round(results.reduce((s, r) => s + r.confidence, 0) / results.length) + (parts.some((p) => !p.cwd) ? 5 : 0)),
    defaultPorts: results.flatMap((r) => r.defaultPorts),
    tier: results.reduce<SupportTier>((worst, r) => (TIER_RANK[r.tier] > TIER_RANK[worst] ? r.tier : worst), "tier1"),
    ecosystem: results[0].ecosystem,
    reasons: parts.flatMap((p) => p.result.reasons.map((r) => `${label(p.result)}${p.cwd ? ` in ${p.cwd}` : ""}: ${r}`)),
    warnings: parts.flatMap((p) => p.result.warnings),
    runnable: results.every((r) => r.runnable),
    packageManager: results.find((r) => r.packageManager)?.packageManager,
    pythonTool: results.find((r) => r.pythonTool)?.pythonTool,
    getInstallSteps: (c: ProjectContext) => parts.flatMap((p) => p.result.getInstallSteps(c).map((s) => withCwd(s, p.cwd))),
    getStartCommands: (c: ProjectContext) => parts.flatMap((p) => p.result.getStartCommands(c).map((s) => withCwd(s, p.cwd))),
  };
}
