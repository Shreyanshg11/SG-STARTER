import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { execSync } from "node:child_process";
import { openInEditor, getRepoUrl } from "../quickActions";

const describePosix = process.platform === "win32" ? describe.skip : describe;

describePosix("quickActions", () => {
  it("resolves opened:true for a real, existing command", async () => {
    const result = await openInEditor("bash" as never, "/tmp");
    expect(result.opened).toBe(true);
  });

  it("resolves opened:false with an error for a command that doesn't exist", async () => {
    const result = await openInEditor("definitely-not-a-real-editor-xyz" as never, "/tmp");
    expect(result.opened).toBe(false);
    expect(result.error).toBeTruthy();
  });

  it("normalizes a real SSH git remote to https", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sgstarter-repo-test-"));
    execSync("git init -q", { cwd: dir });
    execSync("git remote add origin git@github.com:someuser/somerepo.git", { cwd: dir });

    expect(getRepoUrl(dir)).toBe("https://github.com/someuser/somerepo");

    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("returns null when there's no git repo at all", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sgstarter-norepo-test-"));
    expect(getRepoUrl(dir)).toBeNull();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
