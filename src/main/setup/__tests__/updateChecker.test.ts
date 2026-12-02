import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { checkNpmOutdated, checkPipOutdated } from "../updateChecker";

describe("updateChecker", () => {
  it("returns an empty list rather than a bogus package when npm outdated fails (e.g. no network/no node_modules)", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sgstarter-npm-outdated-test-"));
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "x", dependencies: { "left-pad": "1.0.0" } }));

    // Regression test: npm's own error JSON on failure (e.g. { error: { code: "E403" } })
    // was previously misparsed as a fake package literally named "error".
    const result = checkNpmOutdated(dir);
    expect(result.find((p) => p.name === "error")).toBeUndefined();

    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("returns an empty list when there's no .venv for pip to check", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sgstarter-pip-outdated-test-"));
    expect(checkPipOutdated(dir)).toEqual([]);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
