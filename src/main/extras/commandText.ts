import type { StartCommand } from "../../shared/types";

/** Splits a command line into tokens, honouring "double" and 'single' quotes. */
export function splitArgs(input: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote: string | null = null;
  let has = false;
  for (const ch of input) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      has = true;
    } else if (/\s/.test(ch)) {
      if (cur || has) out.push(cur);
      cur = "";
      has = false;
    } else cur += ch;
  }
  if (cur || has) out.push(cur);
  return out;
}

const quoteIfNeeded = (t: string): string => (/[\s"']/.test(t) || t === "" ? `"${t}"` : t);

/** One line per command: `[folder :: ]command arg arg`. */
export function formatCommands(list: { command: string; args: string[]; cwd?: string }[]): string {
  return list
    .map((c) => `${c.cwd && c.cwd !== "." ? `${c.cwd} :: ` : ""}${[c.command, ...c.args].map(quoteIfNeeded).join(" ")}`)
    .join("\n");
}

/**
 * Parses the text form back into commands. A line identical to an existing command keeps that
 * command's id/env/stopCommand, so install-step detection and log tabs keep working.
 */
export function parseCommands(text: string, existing: StartCommand[], idPrefix: string): StartCommand[] {
  const result: StartCommand[] = [];
  const used = new Set<string>();
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"))
    .forEach((line, i) => {
      let cwd: string | undefined;
      let body = line;
      const sep = line.indexOf(" :: ");
      if (sep >= 0) {
        cwd = line.slice(0, sep).trim() || undefined;
        body = line.slice(sep + 4).trim();
      }
      const [command, ...args] = splitArgs(body);
      if (!command) return;
      const same = existing.find(
        (e) => !used.has(e.id) && e.command === command && e.args.join("\u0000") === args.join("\u0000") && (e.cwd ?? ".") === (cwd ?? ".")
      );
      const item: StartCommand = same ?? { id: `${idPrefix}-${i + 1}`, label: body, command, args, ...(cwd ? { cwd } : {}) };
      while (used.has(item.id)) item.id += "x";
      used.add(item.id);
      result.push(item);
    });
  return result;
}
