import type { DetectionResult, FrameworkDetector } from "../../../shared/types";
import { hasEntry } from "../contextBuilder";
import { Evidence } from "../evidence";
import { simpleResult } from "./common";

export const COMPOSE_FILES = ["docker-compose.yml", "docker-compose.yaml", "compose.yml", "compose.yaml"];

/** Tier 1, but only a fallback: a compose file next to real application code should not hide that code. */
export const dockerComposeDetector: FrameworkDetector = {
  id: "docker-compose",
  displayName: "Docker Compose",
  priority: 1,
  detect(ctx): DetectionResult | null {
    const file = COMPOSE_FILES.find((n) => hasEntry(ctx, n));
    if (!file) return null;
    const text = ctx.readText(file) ?? "";
    const ev = new Evidence().add(`${file} is present`, 20).addIf(/^\s*services\s*:/m.test(text), "defines services", 10);
    return simpleResult({
      id: "docker-compose", displayName: "Docker Compose", tier: "tier1", ecosystem: "container", evidence: ev, ports: [], install: [],
      start: [{ id: "compose-up", label: "docker compose up", command: "docker", args: ["compose", "up"], stopCommand: { command: "docker", args: ["compose", "down"] } }],
    });
  },
};
