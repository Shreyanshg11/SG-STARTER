import { redactSecrets } from "../utils/redact";

/** Turns a service's exit into a sentence a person can act on (with the last output lines as the fallback). */
export function explainExit(code: number | null, signal: string | null, tail: string[]): string {
  const text = tail.join("\n");
  const head = code != null ? `Exited with code ${code}.` : `Stopped by signal ${signal ?? "unknown"}.`;
  if (/EADDRINUSE|address already in use|Errno 98|Errno 10048|only one usage of each socket address/i.test(text)) {
    return `${head} The port was already in use when the service tried to listen (another program may have taken it after SG Starter checked). Press Restart to pick a new port.`;
  }
  if (/ModuleNotFoundError|No module named/.test(text)) return `${head} A Python package is missing from the environment. Check the install step, then Restart.`;
  if (/Cannot find module|MODULE_NOT_FOUND/.test(text)) return `${head} A Node package is missing. Run the install step again (press Start), then Restart.`;
  if (/EACCES|Permission denied|Access is denied/i.test(text)) return `${head} A file or port could not be accessed (permissions).`;
  const last = tail.map((l) => l.trim()).filter(Boolean).slice(-3).join(" | ");
  return redactSecrets(last ? `${head} Last output: ${last}` : head);
}
