/**
 * On Windows, several common CLI tools are installed as `.cmd` wrapper
 * scripts rather than real `.exe` binaries — npm, npx, yarn, pnpm, and
 * editor launchers like `code`/`cursor`. Node's `child_process.spawn` and
 * `execFileSync` don't resolve or execute these the way an interactive shell
 * does: spawning "npm" directly fails (ENOENT — can't find it), and even
 * spawning "npm.cmd" directly fails (EINVAL — Windows can't execute a batch
 * script as if it were a native program without a command interpreter).
 * Fixing this fully requires two things together, applied at every call
 * site that uses this: resolveCommand() to get the right name, AND
 * `shell: true` (Windows only) so Windows actually has an interpreter to run
 * it through — exactly how typing the command in a real terminal works.
 */
const WINDOWS_CMD_TOOLS = new Set(["npm", "npx", "yarn", "pnpm", "code", "cursor"]);

export function resolveCommand(command: string, platform: NodeJS.Platform = process.platform): string {
  if (platform !== "win32") return command;
  return WINDOWS_CMD_TOOLS.has(command) ? `${command}.cmd` : command;
}

const SAFE_ARG = /^[A-Za-z0-9_@+=:,./\\-]+$/;
/** Characters we cannot quote reliably for cmd.exe — better to refuse than to risk injection. */
const UNQUOTABLE_ARG = /["%\r\n\0]/;

/**
 * Quotes one argument for `cmd.exe /c`. Spaces, parentheses, & ^ | < > are literal inside double quotes.
 * Throws for `"`, `%`, and control characters, which cmd.exe would still interpret.
 */
export function quoteWinArg(arg: string): string {
  if (UNQUOTABLE_ARG.test(arg)) {
    throw new Error(`Refusing to run: argument contains an unsupported character (" % or a line break): ${JSON.stringify(arg).slice(0, 80)}`);
  }
  if (arg !== "" && SAFE_ARG.test(arg)) return arg;
  return `"${arg.replace(/(\\+)$/, "$1$1")}"`;
}

export interface PreparedSpawn {
  file: string;
  args: string[];
  shell: boolean;
}

/**
 * Single place that decides how to launch a child process.
 * POSIX: direct exec, no shell. Windows: one pre-quoted command line run through cmd.exe
 * (needed for npm.cmd etc.), so nothing relies on Node joining args unquoted.
 */
export function prepareSpawn(command: string, args: string[], platform: NodeJS.Platform = process.platform): PreparedSpawn {
  if (platform !== "win32") return { file: command, args, shell: false };
  const line = [resolveCommand(command, platform), ...args].map(quoteWinArg).join(" ");
  return { file: line, args: [], shell: true };
}
