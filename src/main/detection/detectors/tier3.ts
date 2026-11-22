import type { DetectionResult, FrameworkDetector } from "../../../shared/types";
import { Evidence } from "../evidence";
import { pyScript } from "../pythonTooling";
import { findPyEntry, nodeResult, pythonResult, scriptsOf } from "./common";

/** Generic fallbacks: only used when no real framework matches. They claim nothing about the framework. */
export const nodeScriptDetector: FrameworkDetector = {
  id: "node-script",
  displayName: "Node.js (generic)",
  priority: 1,
  detect(ctx): DetectionResult | null {
    const scripts = scriptsOf(ctx);
    if (!scripts.dev && !scripts.start) return null;
    return nodeResult(ctx, { id: "node-script", displayName: "Node.js (generic)", tier: "tier3", evidence: new Evidence().add("package.json has a dev or start script", 30), ports: [3000], scripts: ["dev", "start"], commandId: "node-start" });
  },
};

export const pythonScriptDetector: FrameworkDetector = {
  id: "python-script",
  displayName: "Python (generic)",
  priority: 1,
  detect(ctx): DetectionResult | null {
    const entry = ["main.py", "app.py"].find((f) => ctx.readText(f) !== null);
    if (!entry) return null;
    return pythonResult(ctx, {
      id: "python-script", displayName: "Python (generic)", tier: "tier3", evidence: new Evidence().add(`${entry} exists`, 25), ports: [],
      build: (d) => ({ id: "python-run", label: `python ${entry}`, ...pyScript(d, entry) }),
    });
  },
};

void findPyEntry;
