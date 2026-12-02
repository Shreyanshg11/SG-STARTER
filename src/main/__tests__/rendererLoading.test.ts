import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { DEV_SERVER_URL, pickRendererSource } from "../rendererSource";

const main = "C:/app/resources/app/dist/main";
const pick = (isPackaged: boolean, env: NodeJS.ProcessEnv = {}) => pickRendererSource({ isPackaged, env, mainDir: main });

describe("which page the window loads (blank-screen regression)", () => {
  it("an unpackaged `npm start` loads the built page, NOT a dev server nobody started", () => {
    expect(pick(false).kind).toBe("file");
    expect(pick(false, {}).kind).toBe("file");
  });
  it("the dev server is used only when SG_STARTER_DEV=1 and the app is not packaged", () => {
    expect(pick(false, { SG_STARTER_DEV: "1" })).toEqual({ kind: "dev", url: DEV_SERVER_URL });
    expect(pick(false, { SG_STARTER_DEV: "true" }).kind).toBe("file");
    expect(pick(true, { SG_STARTER_DEV: "1" }).kind).toBe("file"); // a packaged app can never be pointed at a dev server
  });
  it("the dev URL is fixed: nothing from the environment can choose another page", () => {
    expect(pick(false, { SG_STARTER_DEV: "1", SG_STARTER_DEV_URL: "http://evil.example" })).toEqual({ kind: "dev", url: "http://localhost:5173" });
  });
  it("the file source points at renderer/index.html next to dist/main", () => {
    const s = pick(true);
    expect(s.kind === "file" && s.path.replace(/\\/g, "/")).toMatch(/dist\/renderer\/index\.html$/);
  });
  it("index.ts uses the chooser, shows a load failure instead of staying blank, and no longer treats 'not packaged' as 'dev server'", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../index.ts"), "utf-8");
    expect(src).toContain("pickRendererSource(");
    expect(src).not.toMatch(/const isDev = !app\.isPackaged/);
    expect(src).toContain("did-fail-load");
  });
});

describe("renderer/index.html", () => {
  const html = fs.readFileSync(path.resolve(__dirname, "../../renderer/index.html"), "utf-8");
  it("starts with a DOCTYPE (no Quirks Mode)", () => expect(html.replace(/^\uFEFF/, "").trimStart()).toMatch(/^<!doctype html>/i));
  it("has a CSP that allows only its own scripts: no eval, no inline or remote scripts", () => {
    const csp = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/)?.[1] ?? "";
    const script = csp.split(";").map((d) => d.trim()).find((d) => d.startsWith("script-src")) ?? "";
    expect(script).toBe("script-src 'self'");
    expect(csp).not.toMatch(/unsafe-eval|\*|https?:/);
  });
});

import { sanitizeEntryForDisplay } from "../config/projectRegistry";
import { getFrameworkBadge } from "../../renderer/frameworkMeta";

describe("an odd registry entry must not blank the window (reproduced: missing frameworkId emptied #root)", () => {
  const odd = { projectId: "22222222-2222-4222-8222-222222222222", projectPath: "C:\\Users\\me\\My App", pinned: undefined } as never;
  it("the badge lookup tolerates a missing or non-string framework id", () => {
    for (const bad of [undefined, null, 5, {}]) expect(getFrameworkBadge(bad as never).label).toBe("?");
    expect(getFrameworkBadge("react-vite+fastapi").label).toBe("RV+FA");
  });
  it("entries handed to the window always have string display fields, and the stored entry is not modified", () => {
    const before = JSON.stringify(odd);
    const s = sanitizeEntryForDisplay(odd);
    expect(s).toMatchObject({ projectName: "My App", frameworkId: "unknown", displayName: "Unknown framework", pinned: false });
    expect(JSON.stringify(odd)).toBe(before);
  });
  it("well-formed entries pass through unchanged", () => {
    const ok = { projectId: "i", projectPath: "/p", projectName: "n", frameworkId: "react-vite", displayName: "React", pinned: true, lastRunAt: null, createdAt: "" };
    expect(sanitizeEntryForDisplay(ok)).toEqual(ok);
  });
  it("the window has an error boundary, and registry:list sanitizes entries", () => {
    expect(fs.readFileSync(path.resolve(__dirname, "../../renderer/main.tsx"), "utf-8")).toContain("<ErrorBoundary>");
    expect(fs.readFileSync(path.resolve(__dirname, "../index.ts"), "utf-8")).toMatch(/listRegisteredProjects\(\)\.map\(sanitizeEntryForDisplay\)/);
  });
});
