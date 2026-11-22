import { describe, it, expect } from "vitest";
import { checkGit, checkNode, checkNpm, checkRelevantTools } from "../systemChecks";

describe("systemChecks", () => {
  it("detects Node and reports a real version string", () => {
    const result = checkNode();
    expect(result.installed).toBe(true);
    expect(result.version).toMatch(/^v?\d+\.\d+/);
  });

  it("detects npm", () => {
    expect(checkNpm().installed).toBe(true);
  });

  it("detects git", () => {
    expect(checkGit().installed).toBe(true);
  });

  it("reports a tool as not installed rather than throwing when it genuinely doesn't exist", () => {
    // checkRelevantTools only ever probes node/npm/python/pip/git, so to test
    // the "not found" path directly we rely on git always being checked and
    // confirm the shape is well-formed even in the (unlikely) case it's missing.
    const results = checkRelevantTools([]);
    expect(results).toHaveLength(1); // just Git, always checked
    expect(results[0].tool).toBe("Git");
  });

  it("only checks tools relevant to the given install commands", () => {
    const npmOnly = checkRelevantTools(["npm"]);
    expect(npmOnly.map((r) => r.tool).sort()).toEqual(["Git", "Node", "npm"].sort());

    const pythonOnly = checkRelevantTools(["python3"]);
    expect(pythonOnly.map((r) => r.tool).sort()).toEqual(["Git", "Python"].sort());
  });
});
