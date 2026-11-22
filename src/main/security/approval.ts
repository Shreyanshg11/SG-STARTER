import type { ProjectConfig } from "../../shared/types";
import { readProjectConfig } from "../config/projectConfig";
import { findEnvironments } from "./environments";
import { validateConfigShape } from "./startGate";
import { commandsFingerprint, describeForReview, getTrust, trustProject, type TrustState } from "./trust";

/** Subset of Electron's showMessageBox, injected so the approval flow can be tested without Electron. */
export type ShowMessageBox = (options: {
  type: "warning";
  title: string;
  message: string;
  detail: string;
  buttons: string[];
  defaultId: number;
  cancelId: number;
  noLink: boolean;
  checkboxLabel?: string;
  checkboxChecked?: boolean;
}) => Promise<{ response: number; checkboxChecked?: boolean }>;

type Mode = Exclude<TrustState, "trusted"> | "scripts";
const SCRIPT_PMS = /^(npm|pnpm|yarn|bun|pip3?|uv|poetry|pipenv|composer|bundle|dotnet)(\.cmd|\.exe|\.bat)?$/i;
const MAX_LINES = 40;
const ACK_LABEL = "I understand these folders came with the project (SG Starter did not create them) and contain code that will run.";

function section(title: string, lines: string[]): string {
  if (lines.length === 0) return "";
  const shown = lines.slice(0, MAX_LINES);
  return `${title}\n${shown.map((l) => `  ${l}`).join("\n")}${lines.length > shown.length ? `\n  … and ${lines.length - shown.length} more` : ""}\n\n`;
}

export async function requestTrust(
  config: ProjectConfig,
  mode: Mode,
  show: ShowMessageBox,
  changed: ("commands" | "dependencies")[] = []
): Promise<{ approved: boolean; installScripts: boolean }> {
  const review = describeForReview(config);
  const canRunScripts = config.installSteps.some((s) => SCRIPT_PMS.test(s.command.split(/[\\/]/).pop() ?? ""));
  const needAck = review.environments.length > 0 && mode !== "scripts";
  const title = {
    review: "Review before running this project",
    changed: "This project changed since you approved it",
    environments: "This project contains existing environments",
    scripts: "Allow dependency install scripts?",
  }[mode];
  const envLines = review.environments.map((e) => `${e.path}${e.symlink ? " (symbolic link!)" : ""}`);
  const why = mode === "changed" ? `Changed: ${changed.map((c) => (c === "commands" ? "commands, scripts or executed files" : "dependency files or lockfiles")).join(" and ")}.\n\n` : "";
  const detail =
    why +
    (mode === "scripts"
      ? "An install step needs to run package/build scripts (npm lifecycle scripts or Python builds). They can execute arbitrary code.\n\n"
      : "SG Starter will run the commands below on this computer. They come from the project folder, not from SG Starter.\n\n") +
    section("Commands:", review.commands) +
    section("Scripts these commands run:", review.scripts) +
    section("Local files they execute:", review.files) +
    section("Dependency files (a change to any of them needs a new review):", review.manifests) +
    section("Existing environments (not created by SG Starter):", envLines) +
    (canRunScripts && mode !== "environments" ? "Dependency install scripts: npm/pip packages can run code while installing. Choose whether to allow that.\n" : "");

  const buttons =
    mode === "scripts" ? ["Cancel", "Allow install scripts"]
    : mode === "environments" ? ["Cancel", "Acknowledge and continue"]
    : canRunScripts ? ["Cancel", "Approve (skip install scripts)", "Approve and allow install scripts"]
    : ["Cancel", "Approve"];

  // Environments need an explicit tick-box; approving without it re-asks (max 3 times), it never approves silently.
  for (let attempt = 0; attempt < 3; attempt++) {
    const { response, checkboxChecked } = await show({
      type: "warning", title, message: `${title}: ${config.projectName}`,
      detail: (attempt > 0 ? "Tick the acknowledgement to continue, or choose Cancel.\n\n" : "") + detail,
      buttons, defaultId: mode === "scripts" ? 0 : 1, cancelId: 0, noLink: true,
      ...(needAck ? { checkboxLabel: ACK_LABEL, checkboxChecked: false } : {}),
    });
    if (response <= 0 || response >= buttons.length) return { approved: false, installScripts: false };
    if (needAck && !checkboxChecked) continue;
    return { approved: true, installScripts: mode === "scripts" ? true : canRunScripts && mode !== "environments" && response === 2 };
  }
  return { approved: false, installScripts: false };
}

/**
 * Full approval flow, run in the main process only. The renderer cannot approve anything by itself:
 * it can only ask for this dialog. The config is re-read after the dialog and approval is refused if it
 * changed while the dialog was open.
 */
export async function reviewAndApprove(projectPath: string, show: ShowMessageBox): Promise<{ trusted: boolean; reason?: string }> {
  const read = (): ProjectConfig | null => {
    const raw = readProjectConfig(projectPath);
    return raw && !validateConfigShape(raw) ? { ...raw, projectPath } : null;
  };
  const before = read();
  if (!before) return { trusted: false, reason: "Project config is missing or invalid." };

  const current = getTrust(before);
  const mode: Mode = current.state === "trusted" ? "scripts" : current.state;
  if (mode === "scripts" && current.installScripts) return { trusted: true };

  const shownFingerprint = commandsFingerprint(before);
  const shownEnvs = findEnvironments(before).map((e) => e.path); // exactly what the dialog lists
  const result = await requestTrust(before, mode, show, current.changed);
  if (!result.approved) return { trusted: false, reason: "cancelled" };

  const after = read();
  if (!after || commandsFingerprint(after) !== shownFingerprint) {
    return { trusted: false, reason: "The project changed while the dialog was open. Nothing was approved." };
  }
  // An environment that appeared while the dialog was open was not shown, so it is not acknowledged.
  if (mode === "scripts") trustProject(after, { installScripts: true, knownEnvs: current.knownEnvs });
  else if (mode === "environments") trustProject(after, { installScripts: current.installScripts, knownEnvs: [...current.knownEnvs, ...shownEnvs] });
  else trustProject(after, { installScripts: result.installScripts, knownEnvs: shownEnvs });
  return { trusted: true };
}
