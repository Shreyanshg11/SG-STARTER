/** Start a project; if it needs review, ask the main process to show its native approval dialog, then retry once. */
export async function startWithTrust(projectId: string, projectPath: string) {
  let result = await window.sgStarter.startProject(projectId, projectPath);
  if (result.needsTrust) {
    const approval = await window.sgStarter.trustProject(projectId);
    if (!approval.trusted) return { status: "stopped" as const, error: approval.reason };
    result = await window.sgStarter.startProject(projectId, projectPath);
  }
  return result;
}

/** Same trust flow for a single service. */
export async function startServiceWithTrust(projectId: string, projectPath: string, commandId: string) {
  let result = await window.sgStarter.startService(projectId, projectPath, commandId);
  if (result.needsTrust) {
    const approval = await window.sgStarter.trustProject(projectId);
    if (!approval.trusted) return { status: "stopped" as const, error: approval.reason };
    result = await window.sgStarter.startService(projectId, projectPath, commandId);
  }
  return result;
}
