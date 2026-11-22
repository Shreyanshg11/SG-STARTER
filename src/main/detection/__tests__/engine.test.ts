import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { runDetection } from "../engine";

let tmpRoot: string;

function writeFile(relPath: string, contents: string): void {
  const fullPath = path.join(tmpRoot, relPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, contents);
}

function mkProjectDir(name: string): string {
  const dir = path.join(tmpRoot, name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

beforeAll(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sgstarter-test-"));
});

afterAll(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("runDetection", () => {
  it("detects a React + Vite project", () => {
    const dir = mkProjectDir("react-vite-app");
    writeFile(
      "react-vite-app/package.json",
      JSON.stringify({ dependencies: { react: "^18" }, devDependencies: { vite: "^5" } })
    );
    writeFile("react-vite-app/vite.config.ts", "export default {}");

    const outcome = runDetection(dir);
    expect(outcome.result?.frameworkId).toBe("react-vite");
    expect(outcome.result?.defaultPorts).toEqual([5173]);
  });

  it("detects a Next.js project", () => {
    const dir = mkProjectDir("next-app");
    writeFile("next-app/package.json", JSON.stringify({ dependencies: { next: "^14", react: "^18" } }));
    writeFile("next-app/next.config.js", "module.exports = {}");

    const outcome = runDetection(dir);
    expect(outcome.result?.frameworkId).toBe("nextjs");
  });

  it("detects a FastAPI project and guesses the app.main:app entrypoint when an app/ dir exists", () => {
    const dir = mkProjectDir("fastapi-app");
    writeFile("fastapi-app/requirements.txt", "fastapi==0.111.0\nuvicorn==0.30.0\n");
    fs.mkdirSync(path.join(dir, "app"), { recursive: true });

    const outcome = runDetection(dir);
    expect(outcome.result?.frameworkId).toBe("fastapi");
    const commands = outcome.result?.getStartCommands({} as any) ?? [];
    expect(commands[0].args).toContain("app.main:app");
  });

  it("combines React + Vite and FastAPI into a composite result", () => {
    const dir = mkProjectDir("fullstack-app");
    writeFile(
      "fullstack-app/package.json",
      JSON.stringify({ dependencies: { react: "^18" }, devDependencies: { vite: "^5" } })
    );
    writeFile("fullstack-app/vite.config.ts", "export default {}");
    writeFile("fullstack-app/requirements.txt", "fastapi\nuvicorn\n");

    const outcome = runDetection(dir);
    expect(outcome.result?.frameworkId).toBe("react-vite+fastapi");
    expect(outcome.result?.defaultPorts).toEqual([5173, 8000]);
    expect(outcome.result?.getStartCommands({} as any)).toHaveLength(2);
  });

  it("detects Express only when it has a runnable dev/start script", () => {
    const dir = mkProjectDir("express-app");
    writeFile(
      "express-app/package.json",
      JSON.stringify({ dependencies: { express: "^4" }, scripts: { dev: "nodemon server.js" } })
    );

    const outcome = runDetection(dir);
    expect(outcome.result?.frameworkId).toBe("express");
  });

  it("does not misclassify an Express dependency inside a Next.js custom server as a standalone Express app", () => {
    const dir = mkProjectDir("next-with-express-dep");
    writeFile(
      "next-with-express-dep/package.json",
      JSON.stringify({ dependencies: { next: "^14", react: "^18", express: "^4" } })
    );
    writeFile("next-with-express-dep/next.config.js", "module.exports = {}");

    const outcome = runDetection(dir);
    expect(outcome.result?.frameworkId).toBe("nextjs");
  });

  it("returns no result for a folder with no recognizable framework", () => {
    const dir = mkProjectDir("random-folder");
    writeFile("random-folder/README.md", "just some notes");

    const outcome = runDetection(dir);
    expect(outcome.result).toBeNull();
  });
});
