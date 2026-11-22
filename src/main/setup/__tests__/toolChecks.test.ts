import { describe, it, expect } from "vitest";
import { checkRelevantTools, requiredToolKeys, type CheckFn } from "../systemChecks";
import { baseCommand, toolForCommand } from "../toolHints";

describe("which tools a project needs", () => {
  it.each([
    [["pnpm"], ["git", "pnpm", "node"]],
    [["yarn"], ["git", "yarn", "node"]],
    [["bun"], ["git", "bun"]],
    [["npx"], ["git", "npm", "node"]],
    [[".venv/bin/uvicorn", ".venv/bin/pip"], ["git", "python"]], // project-local binaries only need Python itself
    [[".venv\\Scripts\\python"], ["git", "python"]],
    [["uv"], ["git", "uv"]],
    [["poetry"], ["git", "poetry", "python"]],
    [["pipenv"], ["git", "pipenv", "python"]],
    [["./mvnw"], ["git", "java"]],
    [["mvnw.cmd"], ["git", "java"]],
    [["mvn"], ["git", "mvn", "java"]],
    [["./gradlew", "gradle"], ["git", "java", "gradle"]],
    [["docker"], ["git", "docker"]],
    [["go", "cargo", "dotnet", "composer", "php", "bundle", "ruby"], ["git", "go", "cargo", "dotnet", "composer", "php", "bundle", "ruby"]],
    [["something-unknown"], ["git"]],
  ])("%j → %j", (cmds, expected) => expect(requiredToolKeys(cmds).sort()).toEqual([...expected].sort()));

  it("a pure frontend project is never asked for Python, and vice versa", () => {
    expect(requiredToolKeys(["pnpm", "pnpm"])).not.toContain("python");
    expect(requiredToolKeys([".venv/bin/uvicorn"])).not.toContain("node");
  });
  it("path and extension handling", () => {
    expect(baseCommand("C:\\Program Files\\nodejs\\npm.cmd")).toBe("npm");
    expect(baseCommand("./mvnw")).toBe("mvnw");
    expect(toolForCommand("python3")).toBe("python");
    expect(toolForCommand("py")).toBe("python");
  });
});

describe("tool checks report what is missing and how to get it", () => {
  const fake = (present: string[]): CheckFn => (display, candidates) =>
    candidates.some((c) => present.includes(c)) ? { tool: display, installed: true, version: "1.0" } : { tool: display, installed: false, version: null };

  it("missing tools carry an install hint; present ones do not", () => {
    const r = checkRelevantTools(["pnpm", "uv"], fake(["git", "node", "pnpm"]));
    const uv = r.find((x) => x.tool === "uv")!;
    expect(uv).toMatchObject({ installed: false });
    expect(uv.hint).toMatch(/astral\.sh\/uv/);
    expect(r.find((x) => x.tool === "pnpm")).toEqual({ tool: "pnpm", installed: true, version: "1.0" });
  });
  it("pnpm missing points at corepack; nothing is ever installed automatically", () => {
    const pnpm = checkRelevantTools(["pnpm"], fake(["git", "node"])).find((x) => x.tool === "pnpm")!;
    expect(pnpm.hint).toMatch(/corepack enable/);
  });
  it("Go uses `go version` and Java uses `--version`", () => {
    const seen: Record<string, string | undefined> = {};
    checkRelevantTools(["go", "./mvnw"], (d, c, v) => ((seen[c[0]] = v), { tool: d, installed: true, version: "x" }));
    expect(seen.go).toBe("version");
    expect(seen.java).toBe("--version");
  });
});
