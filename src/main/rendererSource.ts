import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

export const DEV_SERVER_URL = "http://localhost:5173"; // vite.config.ts: port 5173, strictPort

export type RendererSource = { kind: "dev"; url: string } | { kind: "file"; path: string; url: string };

/**
 * Which page the window shows. The Vite dev server is used ONLY when asked for (SG_STARTER_DEV=1) and the app is not
 * packaged. `!app.isPackaged` alone is true for every plain `npm start`, which then waited for a dev server nobody had
 * started and showed Chromium's connection-error page (no DOCTYPE, no CSP) instead of the app. The URL is fixed here,
 * never taken from the environment.
 */
export function pickRendererSource(o: { isPackaged: boolean; env: NodeJS.ProcessEnv; mainDir: string }): RendererSource {
  if (!o.isPackaged && o.env.SG_STARTER_DEV === "1") return { kind: "dev", url: DEV_SERVER_URL };
  const file = path.join(o.mainDir, "../renderer/index.html");
  return { kind: "file", path: file, url: pathToFileURL(file).href };
}

export const rendererMissing = (s: RendererSource): boolean => s.kind === "file" && !fs.existsSync(s.path);
