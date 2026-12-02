import type { InstallStep, ProjectConfig, StartCommand } from "../../shared/types";
import { readProjectConfig, writeProjectConfig } from "../config/projectConfig";
import { configShapeProblem, isCmd } from "../security/startGate";
import { formatCommands, parseCommands, splitArgs } from "./commandText";

type Raw = Record<string, unknown>;

/**
 * Best-effort list of commands from a config file whose shape may be wrong (older versions, hand edits). Valid entries are
 * kept exactly as they are (env, stop command...); broken ones are reduced to what the editor can show and fix.
 * Without this the editor threw on the first odd entry and the project could not be repaired.
 */
function salvage<T extends StartCommand | InstallStep>(list: unknown, prefix: string): T[] {
  if (!Array.isArray(list)) return [];
  const out: T[] = [];
  list.forEach((entry, i) => {
    if (isCmd(entry)) return void out.push(entry as T);
    if (!entry || typeof entry !== "object") return;
    const r = entry as Raw;
    if (typeof r.command !== "string" || !r.command.trim()) return; // nothing to show or run
    const args = Array.isArray(r.args) ? r.args.filter((a): a is string => typeof a === "string") : typeof r.args === "string" ? splitArgs(r.args) : [];
    out.push({
      id: typeof r.id === "string" && r.id ? r.id : `${prefix}-${i + 1}`,
      label: typeof r.label === "string" && r.label ? r.label : [r.command, ...args].join(" "),
      command: r.command,
      args,
      ...(typeof r.cwd === "string" && r.cwd ? { cwd: r.cwd } : {}),
    } as T);
  });
  return out;
}

export interface EditorText {
  startText: string;
  installText: string;
  ports: string;
}

/** What the Commands editor shows. Never throws for a config that fails validation: that is exactly when it is needed. */
export function getEditorText(projectPath: string): EditorText | null {
  const c = readProjectConfig(projectPath) as unknown as Raw | null;
  if (!c) return null;
  const ports = Array.isArray(c.ports) ? c.ports.filter((p) => Number.isInteger(p)) : [];
  return {
    startText: formatCommands(salvage<StartCommand>(c.startCommands, "start")),
    installText: formatCommands(salvage<InstallStep>(c.installSteps, "install")),
    ports: ports.join(", "),
  };
}

/**
 * Saves edited commands. Everything else in the file (project id, pin, created/last-run dates, detection data, unknown
 * fields) is carried over untouched, and the result must pass the same validation the start gate uses before it is written.
 * Not auto-approved: edited commands are re-reviewed in the native dialog on the next Start.
 */
export function saveEditorText(projectPath: string, a: { startText: string; installText: string; ports: string }): ProjectConfig | { error: string } {
  if (typeof a?.startText !== "string" || typeof a.installText !== "string" || typeof a.ports !== "string") return { error: "Invalid request." };
  const c = readProjectConfig(projectPath) as unknown as Raw | null;
  if (!c) return { error: "Project config not found." };
  const startCommands = parseCommands(a.startText, salvage<StartCommand>(c.startCommands, "start"), "start");
  if (startCommands.length === 0) return { error: "Add at least one start command." };
  const ports = a.ports.split(/[,\s]+/).filter(Boolean).map(Number);
  if (ports.some((p) => !Number.isInteger(p) || p < 1 || p > 65535)) return { error: "Ports must be numbers between 1 and 65535." };
  const next = { ...c, startCommands, installSteps: parseCommands(a.installText, salvage<InstallStep>(c.installSteps, "install"), "install"), ports } as unknown as ProjectConfig;
  const problem = configShapeProblem(next);
  if (problem) return { error: problem };
  writeProjectConfig(projectPath, next);
  return next;
}
