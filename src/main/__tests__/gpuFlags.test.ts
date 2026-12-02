import { describe, it, expect } from "vitest";
import { needsGpuFlagRelaunch, buildRelaunchArgs, REQUIRED_GPU_FLAGS } from "../gpuFlags";

describe("gpuFlags", () => {
  it("says a relaunch is needed when a packaged app has no flags at all", () => {
    expect(needsGpuFlagRelaunch(["C:\\Program Files\\SG Starter\\SG Starter.exe"])).toBe(true);
  });

  it("says no relaunch is needed once the required flags are already present", () => {
    const argv = ["electron", ".", ...REQUIRED_GPU_FLAGS];
    expect(needsGpuFlagRelaunch(argv)).toBe(false);
  });

  it("builds relaunch args that carry forward existing args and add only the missing flags", () => {
    const args = buildRelaunchArgs(["C:\\SG Starter.exe", "--some-other-flag"]);
    expect(args).toContain("--some-other-flag");
    for (const flag of REQUIRED_GPU_FLAGS) expect(args).toContain(flag);
  });

  it("never needs a second relaunch after the first one", () => {
    const firstArgv = ["C:\\SG Starter.exe"];
    const relaunchArgs = buildRelaunchArgs(firstArgv);
    const secondArgv = [firstArgv[0], ...relaunchArgs];
    expect(needsGpuFlagRelaunch(secondArgv)).toBe(false);
  });
});
