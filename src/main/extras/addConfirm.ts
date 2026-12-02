import type { ShowMessageBox } from "../security/approval";

/**
 * A folder or ZIP arriving over IPC as "dropped" cannot be told apart from a path a compromised page made up, so
 * main asks the user in a native dialog before registering it. (Folders chosen through the picker need no extra
 * step: the path comes from the OS dialog, not from the page.)
 */
export async function confirmAddPath(show: ShowMessageBox, p: string, kind: "folder" | "zip"): Promise<boolean> {
  const { response } = await show({
    type: "warning", title: "Add this project?", message: `Add this ${kind === "zip" ? "ZIP file" : "folder"} to SG Starter?`,
    detail: `${p}\n\nSG Starter will look inside it to detect the framework and save a small config in a .sgstarter folder${kind === "zip" ? ", after extracting it to its own data folder" : ""}. Nothing is run until you review and approve the commands.`,
    buttons: ["Cancel", "Add project"], defaultId: 0, cancelId: 0, noLink: true,
  });
  return response === 1;
}
