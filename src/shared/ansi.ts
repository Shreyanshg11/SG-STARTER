// CSI sequences (colors, cursor), OSC sequences (titles, hyperlinks) and lone two-character escapes.
const ANSI = new RegExp(
  "\\u001b\\[[0-?]*[ -/]*[@-~]|\\u001b\\][^\\u0007\\u001b]*(?:\\u0007|\\u001b\\\\)|\\u001b[@-Z\\\\-_]",
  "g",
);

/** Removes terminal escape codes so logs read as text instead of "[32m...[0m". */
export function stripAnsi(text: string): string {
  return text.replace(ANSI, "");
}
