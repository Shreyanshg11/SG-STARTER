import { useEffect, useState } from "react";
import type { OrphanProcess } from "../../shared/types";

/** Processes SG Starter launched in an earlier session that are still running (for example after a crash). */
export function OrphanBanner() {
  const [orphans, setOrphans] = useState<OrphanProcess[]>([]);
  const refresh = () => window.sgStarter.getOrphans().then(setOrphans).catch(() => setOrphans([]));
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 20000);
    return () => clearInterval(t);
  }, []);
  if (orphans.length === 0) return null;
  return (
    <p className="notice">
      {orphans.length} process(es) from an earlier SG Starter session are still running (PID {orphans.map((o) => o.pid).join(", ")}). SG Starter started them, so it can stop them.{" "}
      <button className="chip-button" onClick={async () => { await window.sgStarter.stopOrphans(); refresh(); }}>Stop them</button>
    </p>
  );
}
