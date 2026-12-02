import { describe, it, expect } from "vitest";
import { applyInstallPolicy } from "../installPolicy";

const step = (command: string, args: string[]) => ({ id: "x", label: `${command} ${args.join(" ")}`, command, args });
const args = (r: ReturnType<typeof applyInstallPolicy>) => ("step" in r ? r.step.args : null);

describe("applyInstallPolicy (scripts not approved)", () => {
  it.each([
    ["npm", ["install"]], ["npm", ["ci"]], ["npm.cmd", ["i"]], ["pnpm", ["add", "left-pad"]], ["bun", ["install"]], ["yarn", []],
  ])("%s %j gets --ignore-scripts", (cmd, a) => {
    expect(args(applyInstallPolicy(step(cmd, a), false))).toEqual([...a, "--ignore-scripts"]);
  });
  it("does not duplicate the flag, and leaves non-install commands alone", () => {
    expect(args(applyInstallPolicy(step("npm", ["install", "--ignore-scripts"]), false))).toEqual(["install", "--ignore-scripts"]);
    expect(args(applyInstallPolicy(step("npm", ["run", "dev"]), false))).toEqual(["run", "dev"]);
    expect(args(applyInstallPolicy(step("python", ["-m", "venv", ".venv"]), false))).toEqual(["-m", "venv", ".venv"]);
  });
  it("pip install uses wheels only (no setup.py execution), on POSIX and Windows paths", () => {
    expect(args(applyInstallPolicy(step(".venv/bin/pip", ["install", "-r", "requirements.txt"]), false))).toEqual(["install", "-r", "requirements.txt", "--only-binary=:all:"]);
    expect(args(applyInstallPolicy(step(".venv\\Scripts\\pip.exe", ["install", "flask"]), false))).toEqual(["install", "flask", "--only-binary=:all:"]);
  });
  it.each([["-e", "."], ["."], ["./sub"], [".\\sub"], ["--editable", "."]])("pip install %j is blocked (runs the project's own build code)", (...a) => {
    expect(applyInstallPolicy(step(".venv/bin/pip", ["install", ...a]), false)).toHaveProperty("blocked");
  });
  it("everything is untouched once install scripts are approved", () => {
    expect(args(applyInstallPolicy(step("npm", ["install"]), true))).toEqual(["install"]);
    expect(args(applyInstallPolicy(step(".venv/bin/pip", ["install", "-e", "."]), true))).toEqual(["install", "-e", "."]);
  });
});

describe("applyInstallPolicy: package managers added in Phase 4", () => {
  it("uv gets --no-build (an old uv fails loudly on the unknown flag instead of ignoring it); no duplicates", () => {
    expect(args(applyInstallPolicy(step("uv", ["sync", "--no-install-project"]), false))).toEqual(["sync", "--no-install-project", "--no-build"]);
    expect(args(applyInstallPolicy(step("uv", ["sync", "--no-build"]), false))).toEqual(["sync", "--no-build"]);
    expect(args(applyInstallPolicy(step("uv", ["run", "--no-sync", "uvicorn"]), false))).toEqual(["run", "--no-sync", "uvicorn"]);
  });
  it("composer runs without scripts and plugins", () => {
    expect(args(applyInstallPolicy(step("composer", ["install"]), false))).toEqual(["install", "--no-scripts", "--no-plugins"]);
    expect(args(applyInstallPolicy(step("composer", ["install", "--no-scripts"]), false))).toEqual(["install", "--no-scripts", "--no-plugins"]);
  });
  it.each([
    ["poetry", ["install", "--no-root"]], ["pipenv", ["install"]], ["bundle", ["install"]], ["dotnet", ["restore"]],
  ])("%s cannot be restricted, so it is blocked (not silently run) until install scripts are approved", (cmd, a) => {
    const r = applyInstallPolicy(step(cmd, a), false);
    expect(r).toHaveProperty("blocked");
    expect("blocked" in r && r.blocked).toMatch(/Approve install scripts/);
    expect(args(applyInstallPolicy(step(cmd, a), true))).toEqual(a);
  });
  it("blocked steps are never rewritten into something that merely looks restricted", () => {
    for (const [cmd, a] of [["poetry", ["install"]], ["pipenv", ["sync"]], ["bundle", ["install"]]] as const) {
      expect(applyInstallPolicy(step(cmd, [...a]), false)).not.toHaveProperty("step");
    }
  });
  it("commands that are not installs are untouched", () => {
    expect(args(applyInstallPolicy(step("poetry", ["run", "uvicorn"]), false))).toEqual(["run", "uvicorn"]);
    expect(args(applyInstallPolicy(step("docker", ["build", "-t", "x", "."]), false))).toEqual(["build", "-t", "x", "."]);
  });
});
