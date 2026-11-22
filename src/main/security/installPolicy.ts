import type { InstallStep } from "../../shared/types";

const NODE_PMS = new Set(["npm", "pnpm", "yarn", "bun"]);
const NODE_INSTALL = new Set(["install", "i", "ci", "add", "update", "up", "upgrade"]);
const isPip = (command: string): boolean => /(^|[\\/])pip(3)?(\.exe)?$/i.test(command);

export type PolicyResult = { step: InstallStep } | { blocked: string };

/**
 * Dependency install scripts (npm lifecycle hooks, pip sdist builds) run arbitrary code from packages and from
 * the project itself. Unless the user explicitly approved them, install steps run in a restricted mode:
 *   npm/pnpm/yarn/bun: --ignore-scripts      pip: --only-binary=:all: (no setup.py execution)
 * Steps that cannot work without running the project's own build code are blocked, not silently run.
 */
export function applyInstallPolicy(step: InstallStep, allowScripts: boolean): PolicyResult {
  if (allowScripts) return { step };
  const command = step.command.split(/[\\/]/).pop()!.toLowerCase().replace(/\.cmd$/, "");

  if (NODE_PMS.has(command) && (step.args.length === 0 ? command === "yarn" : NODE_INSTALL.has(step.args[0]))) {
    return { step: step.args.includes("--ignore-scripts") ? step : { ...step, args: [...step.args, "--ignore-scripts"] } };
  }

  if (isPip(step.command) && step.args.includes("install")) {
    const editableOrLocal = step.args.some((a) => a === "-e" || a === "--editable" || a.startsWith("-e") || a === "." || /^\.[\\/]/.test(a));
    if (editableOrLocal) {
      return { blocked: `"${step.label}" builds this project's own package, which runs its build scripts. Approve install scripts to run it.` };
    }
    return { step: step.args.some((a) => a.startsWith("--only-binary")) ? step : { ...step, args: [...step.args, "--only-binary=:all:"] } };
  }

  if (command === "uv" && ["sync", "add", "lock"].includes(step.args[0])) {
    // uv fails loudly on an unknown flag, so an old uv cannot silently ignore this restriction.
    return { step: step.args.includes("--no-build") ? step : { ...step, args: [...step.args, "--no-build"] } };
  }
  if (command === "composer" && ["install", "update", "require"].includes(step.args[0])) {
    const extra = ["--no-scripts", "--no-plugins"].filter((f) => !step.args.includes(f));
    return { step: extra.length ? { ...step, args: [...step.args, ...extra] } : step };
  }
  const cannotRestrict: Record<string, [string[], string]> = {
    poetry: [["install", "add", "update", "sync"], "Poetry has no option to disable dependency build scripts."],
    pipenv: [["install", "sync", "update"], "Pipenv has no option to disable dependency build scripts."],
    bundle: [["install", "update"], "Bundler runs the Gemfile and native extension builds."],
    dotnet: [["restore"], "dotnet restore can run MSBuild targets defined by the project."],
  };
  const rule = cannotRestrict[command];
  if (rule && rule[0].includes(step.args[0])) {
    return { blocked: `"${step.label}" cannot run in restricted mode: ${rule[1]} Approve install scripts to run it.` };
  }
  return { step };
}
