import { execFileSync } from "node:child_process";
import { resolveCommand } from "../utils/platformCommand";
import { TOOL_HINTS, toolForCommand, baseCommand } from "./toolHints";

export interface ToolCheckResult {
  tool: string;
  installed: boolean;
  version: string | null;
  /** how to get the tool when it is missing */
  hint?: string;
}

/** Tries each candidate command name in order (e.g. "python3" then "python") and returns the first that responds. */
function checkTool(displayName: string, candidates: string[], versionArg = "--version"): ToolCheckResult {
  for (const command of candidates) {
    try {
      const output = execFileSync(resolveCommand(command), [versionArg], {
        encoding: "utf-8",
        timeout: 5000,
        shell: process.platform === "win32",
      }).trim();
      return { tool: displayName, installed: true, version: output.split("\n")[0] };
    } catch {
      // Try the next candidate name.
    }
  }
  return { tool: displayName, installed: false, version: null };
}

export type CheckFn = (displayName: string, candidates: string[], versionArg?: string) => ToolCheckResult;

const SPEC: Record<string, { display: string; candidates: string[]; versionArg?: string }> = {
  git: { display: "Git", candidates: ["git"] },
  node: { display: "Node", candidates: ["node"] },
  npm: { display: "npm", candidates: ["npm"] },
  pnpm: { display: "pnpm", candidates: ["pnpm"] },
  yarn: { display: "yarn", candidates: ["yarn"] },
  bun: { display: "bun", candidates: ["bun"] },
  python: { display: "Python", candidates: process.platform === "win32" ? ["python", "py", "python3"] : ["python3", "python", "py"] },
  pip: { display: "pip", candidates: ["pip3", "pip"] },
  uv: { display: "uv", candidates: ["uv"] },
  poetry: { display: "poetry", candidates: ["poetry"] },
  pipenv: { display: "pipenv", candidates: ["pipenv"] },
  java: { display: "Java", candidates: ["java"], versionArg: "--version" },
  mvn: { display: "Maven", candidates: ["mvn"] },
  gradle: { display: "Gradle", candidates: ["gradle"] },
  docker: { display: "Docker", candidates: ["docker"] },
  go: { display: "Go", candidates: ["go"], versionArg: "version" },
  cargo: { display: "Cargo", candidates: ["cargo"] },
  dotnet: { display: ".NET SDK", candidates: ["dotnet"] },
  composer: { display: "Composer", candidates: ["composer"] },
  php: { display: "PHP", candidates: ["php"] },
  bundle: { display: "Bundler", candidates: ["bundle"] },
  ruby: { display: "Ruby", candidates: ["ruby"] },
};

/**
 * Which tools a project's commands actually need, in check order. Project-local binaries (.venv, node_modules)
 * only need their runtime, wrappers (mvnw, gradlew) need Java, and a pure-frontend project is never told it needs Python.
 */
export function requiredToolKeys(commands: string[]): string[] {
  const keys = new Set<string>(["git"]); // always check Git
  for (const command of commands) {
    const key = toolForCommand(command);
    if (!key) continue;
    keys.add(key);
    if (["npm", "pnpm", "yarn"].includes(key)) keys.add("node");
    if (key === "pip" || key === "pipenv" || key === "poetry") keys.add("python");
    if (key === "mvn" || key === "gradle") keys.add("java");
  }
  void baseCommand;
  return [...keys].filter((k) => k in SPEC);
}

export function checkRelevantTools(commands: string[], check: CheckFn = checkTool): ToolCheckResult[] {
  return requiredToolKeys(commands).map((key) => {
    const s = SPEC[key];
    const r = check(s.display, s.candidates, s.versionArg);
    return r.installed ? r : { ...r, hint: TOOL_HINTS[key] };
  });
}

export const checkNode = (): ToolCheckResult => checkTool("Node", ["node"]);
export const checkNpm = (): ToolCheckResult => checkTool("npm", ["npm"]);
export const checkPython = (): ToolCheckResult => checkTool("Python", process.platform === "win32" ? ["python", "py", "python3"] : ["python3", "python"]);
export const checkPip = (): ToolCheckResult => checkTool("pip", ["pip3", "pip"]);
export const checkGit = (): ToolCheckResult => checkTool("Git", ["git"]);
