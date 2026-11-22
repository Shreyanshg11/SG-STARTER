import type { InstallStep, PortAssignment, ProjectConfig, SetupPlan, SetupStepInfo, ToolStatus } from "../../shared/types";
import { formatCommands } from "../extras/commandText";
import { applyInstallPolicy } from "../security/installPolicy";
import { redactSecrets } from "../utils/redact";
import { planEnvSync } from "../ports/envSync";

export interface SetupDeps {
  checkTools(commands: string[]): ToolStatus[];
  pendingSteps(config: ProjectConfig): InstallStep[];
  allocate(config: ProjectConfig): Promise<PortAssignment[]>;
  envTargets(config: ProjectConfig): SetupPlan["env"]["targets"];
  trust(config: ProjectConfig): SetupPlan["trust"];
}

/**
 * Everything the user should know before pressing Start, computed without running or writing anything:
 * what was detected and why, which tools are missing, which install steps will run (and whether in restricted
 * mode), the exact commands, the ports each service will get, and the env files and variables involved.
 */
export async function buildSetupPlan(config: ProjectConfig, deps: SetupDeps): Promise<SetupPlan> {
  const trust = deps.trust(config);
  const tools = deps.checkTools([...config.installSteps, ...config.startCommands].map((c) => c.command));
  const pending = new Set(deps.pendingSteps(config).map((s) => s.id + "\u0000" + (s.cwd ?? "")));

  const installSteps: SetupStepInfo[] = config.installSteps.map((step) => {
    const base = { id: step.id, label: redactSecrets(step.label), command: redactSecrets([step.command, ...step.args].join(" ")), cwd: step.cwd ?? "." };
    if (!pending.has(step.id + "\u0000" + (step.cwd ?? ""))) return { ...base, state: "done", note: "Already installed." };
    const policy = applyInstallPolicy(step, trust.installScripts);
    if ("blocked" in policy) return { ...base, state: "blocked", note: policy.blocked };
    const restricted = policy.step.args.join(" ") !== step.args.join(" ");
    return restricted
      ? { ...base, state: "restricted", note: `Runs as: ${redactSecrets([policy.step.command, ...policy.step.args].join(" "))} (install scripts are not approved).` }
      : { ...base, state: "pending", note: null };
  });

  const ports = await deps.allocate(config);
  const envPlan = planEnvSync(config, ports);

  const blockers: string[] = [];
  for (const t of tools) if (!t.installed) blockers.push(`${t.tool} is not installed.${t.hint ? " " + t.hint : ""}`);
  for (const s of installSteps) if (s.state === "blocked") blockers.push(`"${s.label}" is blocked: ${s.note}`);
  for (const p of ports) if (p.failed) blockers.push(`${p.serviceId}: ${p.reason}.`);

  return {
    frameworkName: config.displayName,
    detection: config.detection ?? null,
    trust,
    tools,
    installSteps,
    startCommands: formatCommands(config.startCommands).split("\n").filter(Boolean).map(redactSecrets),
    ports,
    env: { targets: deps.envTargets(config), syncs: envPlan.items, warnings: envPlan.warnings },
    blockers,
    ready: blockers.length === 0,
  };
}
