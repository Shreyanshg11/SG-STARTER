interface FrameworkBadge {
  label: string;
  color: string;
}

const KNOWN_BADGES: Record<string, FrameworkBadge> = {
  "react-vite": { label: "RV", color: "#61dafb" },
  nextjs: { label: "N", color: "#e8e9ec" },
  fastapi: { label: "FA", color: "#05998b" },
  express: { label: "EX", color: "#9a9ea8" },
};

const DEFAULT_BADGE: FrameworkBadge = { label: "?", color: "#5b8cff" };

/**
 * Returns a badge for a frameworkId, including composite ids like
 * "react-vite+fastapi" (combines each part's short label, e.g. "RV+FA").
 */
export function getFrameworkBadge(frameworkId: string): FrameworkBadge {
  if (typeof frameworkId !== "string") return DEFAULT_BADGE; // a registry entry without a framework must not blank the whole window
  if (KNOWN_BADGES[frameworkId]) return KNOWN_BADGES[frameworkId];

  if (frameworkId.includes("+")) {
    const parts = frameworkId.split("+");
    const labels = parts.map((p) => KNOWN_BADGES[p]?.label ?? "?");
    return { label: labels.join("+"), color: KNOWN_BADGES[parts[0]]?.color ?? DEFAULT_BADGE.color };
  }

  return DEFAULT_BADGE;
}
