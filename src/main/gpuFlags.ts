/**
 * The GPU-sandbox crash we hit during development only went away when
 * `--disable-gpu-sandbox --in-process-gpu` were passed as real command-line
 * arguments to electron.exe — setting them via `app.commandLine.appendSwitch()`
 * in JS was not sufficient on the affected machine (some low-level GPU
 * process-spawn decisions appear to be locked in by Chromium's native
 * startup before our JS runs). A packaged, double-clicked .exe has no
 * command-line flags at all, so without this, it would hit the same crash
 * with no way for a user to add flags manually.
 *
 * The fix: if the required flags aren't already present in argv, relaunch
 * the app as a brand new OS process with them added, then exit the current
 * one. This reproduces exactly the launch method that was proven to work,
 * automatically, regardless of whether the app was started via `npm start`,
 * a desktop shortcut, or a double-clicked .exe.
 */
export const REQUIRED_GPU_FLAGS = ["--disable-gpu-sandbox", "--in-process-gpu"];

export function needsGpuFlagRelaunch(argv: string[]): boolean {
  return !REQUIRED_GPU_FLAGS.every((flag) => argv.includes(flag));
}

/** Builds the argv for the relaunch, carrying forward any existing args and adding the missing flags exactly once. */
export function buildRelaunchArgs(argv: string[]): string[] {
  const existingArgs = argv.slice(1); // argv[0] is the executable path itself.
  const missingFlags = REQUIRED_GPU_FLAGS.filter((flag) => !existingArgs.includes(flag));
  return [...existingArgs, ...missingFlags];
}
