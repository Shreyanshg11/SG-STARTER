import type { PortAssignment, PortRow, PortUsage, StartCommand } from "../../shared/types";

export interface PortsItem {
  projectId: string;
  projectName: string;
  commands: StartCommand[];
  ports: number[];
}

/**
 * Every service of every registered project with the port it uses (running) or would use (stopped), whether that
 * port is occupied and by what, and which other projects want the same configured port.
 */
export async function buildPortsOverview(
  items: PortsItem[],
  assignments: Map<string, PortAssignment[]>,
  isLive: (projectId: string, serviceId: string) => boolean,
  inspect: (ports: number[]) => Promise<PortUsage[]>
): Promise<PortRow[]> {
  const rows: PortRow[] = items.flatMap((it) =>
    it.commands.map((c, i) => {
      const desired = it.ports[i] ?? null;
      const running = isLive(it.projectId, c.id);
      const actual = assignments.get(it.projectId)?.find((a) => a.serviceId === c.id)?.actual ?? null;
      return { projectId: it.projectId, projectName: it.projectName, serviceId: c.id, desired, port: running ? actual ?? desired : desired, running, inUse: false, owner: null, conflictsWith: [] } as PortRow;
    })
  );

  const distinct = [...new Set(rows.map((r) => r.port).filter((p): p is number => p != null))];
  const usage = new Map<number, PortUsage>();
  for (let i = 0; i < distinct.length; i += 20) for (const u of await inspect(distinct.slice(i, i + 20))) usage.set(u.port, u);
  for (const r of rows) {
    const u = r.port != null ? usage.get(r.port) : undefined;
    r.inUse = u?.inUse ?? false;
    r.owner = u?.inUse && (u.pid != null || u.name) ? { pid: u.pid, name: u.name } : null;
    r.conflictsWith = r.desired == null ? [] : rows.filter((o) => o.projectId !== r.projectId && o.desired === r.desired).map((o) => `${o.projectName}/${o.serviceId}`);
  }
  return rows;
}
