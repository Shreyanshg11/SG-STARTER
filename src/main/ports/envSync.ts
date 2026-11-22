import * as path from "node:path";
import * as fs from "node:fs";
import type { EnvSyncItem, PortAssignment, ProjectConfig } from "../../shared/types";
import { assertNoSymlinkWithin } from "../utils/safeFs";

/** Services that serve a UI and the ones that serve an API, by the command id the detectors give them. */
export const FRONTEND_IDS = new Set(["vite-dev", "next-dev", "vue-dev", "ng-serve", "svelte-dev", "sveltekit-dev", "nuxt-dev"]);
export const BACKEND_IDS = new Set(["uvicorn-dev", "django-runserver", "flask-run", "express-start", "nest-dev", "spring-run", "node-start", "python-run", "artisan-serve", "rails-server", "go-run", "dotnet-run"]);
export const roleOf = (id: string): "frontend" | "backend" | "other" => (FRONTEND_IDS.has(id) ? "frontend" : BACKEND_IDS.has(id) ? "backend" : "other");

/** In increasing precedence, as Vite and Next.js load them. `.env.example` is only a declaration of intent. */
const ENV_FILES = [".env", ".env.development", ".env.local", ".env.development.local"];
const EXAMPLE_FILES = [".env.example", ".env.sample", ".env.template"];
/**
 * Only client-side variables with a public prefix can ever be set, so a project can never make SG Starter inject
 * NODE_OPTIONS, PATH, LD_PRELOAD or anything else that changes how programs run.
 */
export const SAFE_VAR = /^(?:VITE|REACT_APP|NEXT_PUBLIC|NUXT_PUBLIC|PUBLIC|VUE_APP)_[A-Z0-9_]*$/;
const API_HINT = /(API|BACKEND|SERVER|BASE|URL|HOST|ENDPOINT)/;
const LOCAL_URL = /^(https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])):(\d{1,5})(\/[^\s]*)?$/i;
const ORIGIN_KEY = /(CORS|ORIGIN|ALLOWED|FRONTEND|CLIENT)/i;

export function parseEnvAssignments(text: string): { key: string; value: string }[] {
  const out: { key: string; value: string }[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    const q = v.match(/^(["'])(.*?)\1/);
    v = q ? q[2] : v.replace(/\s+#.*$/, "");
    out.push({ key: m[1], value: v });
  }
  return out;
}

export type EnvReader = (projectPath: string, absFile: string) => string | null;
export const readEnvFile: EnvReader = (projectPath, absFile) => {
  try {
    assertNoSymlinkWithin(projectPath, absFile);
    return fs.readFileSync(absFile, "utf-8");
  } catch {
    return null;
  }
};

export interface EnvSyncPlan {
  items: EnvSyncItem[];
  warnings: string[];
}

/** Variables declared in a folder's env files with their effective value (highest precedence wins). */
function declared(projectPath: string, dir: string, read: EnvReader): Map<string, { value: string; file: string }> {
  const out = new Map<string, { value: string; file: string }>();
  for (const f of [...EXAMPLE_FILES, ...ENV_FILES]) {
    const text = read(projectPath, path.join(dir, f));
    if (text) for (const { key, value } of parseEnvAssignments(text)) out.set(key, { value, file: f });
  }
  return out;
}

/**
 * Keeps frontend API URLs pointing at the backend's REAL port. Only variables the project already declares are
 * considered (SG Starter never invents one), only localhost URLs are rewritten, and nothing is written to disk
 * here: the result is injected into the frontend process environment at launch, which takes precedence over
 * .env files in Vite, Next.js and Create React App. Anything that cannot be fixed safely becomes a warning.
 */
export function planEnvSync(config: Pick<ProjectConfig, "projectPath" | "startCommands">, assignments: PortAssignment[], read: EnvReader = readEnvFile): EnvSyncPlan {
  const items: EnvSyncItem[] = [];
  const warnings: string[] = [];
  const byId = new Map(assignments.map((a) => [a.serviceId, a]));
  const services = config.startCommands.map((c) => ({ cmd: c, role: roleOf(c.id), a: byId.get(c.id) ?? null }));
  const backends = services.filter((s) => s.role === "backend" && s.a?.desired != null && s.a.actual != null);
  const frontends = services.filter((s) => s.role === "frontend");

  for (const f of frontends) {
    const dir = path.resolve(config.projectPath, f.cmd.cwd ?? ".");
    const rel = f.cmd.cwd ?? ".";
    for (const [variable, { value, file }] of declared(config.projectPath, dir, read)) {
      if (!SAFE_VAR.test(variable) || !API_HINT.test(variable)) continue;
      const m = LOCAL_URL.exec(value);
      if (!m) continue;
      const port = Number(m[2]);
      const target = backends.find((b) => b.a!.desired === port) ?? backends.find((b) => b.a!.actual === port);
      if (!target) {
        if (backends.length > 0) warnings.push(`${rel}/${file}: ${variable} points to localhost:${port}, which is not one of this project's services (${backends.map((b) => b.a!.actual).join(", ")}).`);
        continue;
      }
      if (target.a!.actual === port) continue; // already correct
      items.push({
        serviceId: f.cmd.id, dir: rel, variable, declaredValue: value, file,
        value: value.replace(/^(https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])):\d+/i, `$1:${target.a!.actual}`), backendId: target.cmd.id,
        reason: `${target.cmd.id} will run on port ${target.a!.actual}, not ${port}`,
      });
    }
  }

  for (const b of backends) {
    const dir = path.resolve(config.projectPath, b.cmd.cwd ?? ".");
    for (const [variable, { value, file }] of declared(config.projectPath, dir, read)) {
      if (!ORIGIN_KEY.test(variable)) continue;
      for (const m of value.matchAll(/\b(?:localhost|127\.0\.0\.1):(\d{1,5})\b/gi)) {
        const fe = frontends.find((f) => f.a?.desired === Number(m[1]) && f.a.actual !== f.a.desired);
        if (fe) warnings.push(`${b.cmd.cwd ?? "."}/${file}: ${variable} still allows localhost:${m[1]}, but ${fe.cmd.id} will run on ${fe.a!.actual}. Update it (SG Starter does not change backend settings).`);
      }
    }
  }
  return { items, warnings };
}

/** The environment overrides one service should receive at launch. */
export function envForService(plan: EnvSyncPlan, serviceId: string): Record<string, string> {
  return Object.fromEntries(plan.items.filter((i) => i.serviceId === serviceId && SAFE_VAR.test(i.variable) && LOCAL_URL.test(i.value)).map((i) => [i.variable, i.value]));
}
