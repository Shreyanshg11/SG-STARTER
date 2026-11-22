import type { DetectionResult, FrameworkDetector, ProjectContext } from "../../../shared/types";
import { dependsOn, firstEntryStartingWith, hasEntry, hasEntryStartingWith } from "../contextBuilder";
import { Evidence } from "../evidence";
import { nodeResult, scriptsOf } from "./common";

const MIN = 40;
const cfgPort = (ctx: ProjectContext, file: string | null): number | null => {
  const m = file ? ctx.readText(file)?.match(/\bport\s*:\s*(\d{2,5})\b/) : null;
  return m ? Number(m[1]) : null;
};

// ---------- Tier 1 ----------

export const reactViteDetector: FrameworkDetector = {
  id: "react-vite",
  displayName: "React + Vite",
  priority: 10,
  detect(ctx): DetectionResult | null {
    const viteCfg = firstEntryStartingWith(ctx, "vite.config");
    const viteDep = dependsOn(ctx, "vite");
    if (!dependsOn(ctx, "react") || (!viteDep && !viteCfg)) return null;
    const ev = new Evidence()
      .add("react is a dependency", 35)
      .addIf(viteDep, "vite is a dependency", 25)
      .addIf(viteCfg, `${viteCfg} is present`, 25)
      .addIf(dependsOn(ctx, "@vitejs/plugin-react") || dependsOn(ctx, "@vitejs/plugin-react-swc"), "@vitejs/plugin-react is installed", 5)
      .addIf(hasEntry(ctx, "index.html"), "index.html at the project root", 5)
      .addIf(dependsOn(ctx, "next"), "next is a dependency, so Next.js owns the build", -60);
    if (ev.confidence < MIN) return null;
    return nodeResult(ctx, { id: "react-vite", displayName: "React + Vite", tier: "tier1", evidence: ev, ports: [cfgPort(ctx, viteCfg) ?? 5173], scripts: ["dev", "start"], exec: { bin: "vite", args: [] }, commandId: "vite-dev" });
  },
};

export const nextjsDetector: FrameworkDetector = {
  id: "nextjs",
  displayName: "Next.js",
  priority: 10,
  detect(ctx): DetectionResult | null {
    const cfg = firstEntryStartingWith(ctx, "next.config");
    const dep = dependsOn(ctx, "next");
    if (!dep && !cfg) return null;
    const scripts = scriptsOf(ctx);
    const ev = new Evidence()
      .addIf(dep, "next is a dependency", 45)
      .addIf(cfg, `${cfg} is present`, 30)
      .addIf(/\bnext\b/.test(scripts.dev ?? ""), "scripts.dev runs next", 10)
      .addIf(hasEntry(ctx, "app") || hasEntry(ctx, "pages"), "app/ or pages/ directory", 5);
    if (ev.confidence < MIN) return null;
    return nodeResult(ctx, { id: "nextjs", displayName: "Next.js", tier: "tier1", evidence: ev, ports: [3000], scripts: ["dev"], exec: { bin: "next", args: ["dev"] }, commandId: "next-dev" });
  },
};

export const vueDetector: FrameworkDetector = {
  id: "vue",
  displayName: "Vue",
  priority: 10,
  detect(ctx): DetectionResult | null {
    if (!dependsOn(ctx, "vue")) return null;
    const viteCfg = firstEntryStartingWith(ctx, "vite.config");
    const vite = dependsOn(ctx, "vite") || viteCfg !== null;
    const cli = dependsOn(ctx, "@vue/cli-service");
    const ev = new Evidence()
      .add("vue is a dependency", 40)
      .addIf(vite, "vite is configured", 20)
      .addIf(cli, "@vue/cli-service is installed (Vue CLI)", 35)
      .addIf(hasEntryStartingWith(ctx, "vue.config"), "vue.config.* is present", 10)
      .addIf(ctx.readText("src/App.vue") !== null, "src/App.vue exists", 10)
      .addIf(dependsOn(ctx, "nuxt"), "nuxt is a dependency, so Nuxt owns the build", -40);
    if (ev.confidence < MIN) return null;
    return nodeResult(ctx, {
      id: "vue", displayName: cli && !vite ? "Vue (Vue CLI)" : vite ? "Vue + Vite" : "Vue", tier: "tier1", evidence: ev,
      ports: [cli && !vite ? 8080 : cfgPort(ctx, viteCfg) ?? 5173], scripts: cli && !vite ? ["serve", "dev", "start"] : ["dev", "serve", "start"],
      exec: cli && !vite ? { bin: "vue-cli-service", args: ["serve"] } : { bin: "vite", args: [] }, commandId: "vue-dev",
    });
  },
};

export const angularDetector: FrameworkDetector = {
  id: "angular",
  displayName: "Angular",
  priority: 10,
  detect(ctx): DetectionResult | null {
    if (!dependsOn(ctx, "@angular/core")) return null;
    const ev = new Evidence()
      .add("@angular/core is a dependency", 40)
      .addIf(hasEntry(ctx, "angular.json"), "angular.json is present", 30)
      .addIf(dependsOn(ctx, "@angular/cli"), "@angular/cli is installed", 10)
      .addIf(/\bng serve\b/.test(scriptsOf(ctx).start ?? ""), "scripts.start runs ng serve", 10);
    if (ev.confidence < MIN) return null;
    return nodeResult(ctx, { id: "angular", displayName: "Angular", tier: "tier1", evidence: ev, ports: [4200], scripts: ["start", "dev", "serve"], exec: { bin: "ng", args: ["serve"] }, commandId: "ng-serve" });
  },
};

export const nestjsDetector: FrameworkDetector = {
  id: "nestjs",
  displayName: "NestJS",
  priority: 8,
  detect(ctx): DetectionResult | null {
    if (!dependsOn(ctx, "@nestjs/core")) return null;
    const ev = new Evidence()
      .add("@nestjs/core is a dependency", 45)
      .addIf(hasEntry(ctx, "nest-cli.json"), "nest-cli.json is present", 25)
      .addIf(dependsOn(ctx, "@nestjs/cli"), "@nestjs/cli is installed", 10);
    if (ev.confidence < MIN) return null;
    return nodeResult(ctx, { id: "nestjs", displayName: "NestJS", tier: "tier1", evidence: ev, ports: [3000], scripts: ["start:dev", "dev", "start"], exec: { bin: "nest", args: ["start", "--watch"] }, commandId: "nest-dev" });
  },
};

export const expressDetector: FrameworkDetector = {
  id: "express",
  displayName: "Express",
  // Lower than the frameworks above: a project can depend on express as a minor dependency
  // (Next.js custom server, NestJS platform). A higher-scoring detector wins.
  priority: 5,
  detect(ctx): DetectionResult | null {
    if (!dependsOn(ctx, "express")) return null;
    const scripts = scriptsOf(ctx);
    if (!scripts.dev && !scripts.start) return null;
    const entry = ["server.js", "app.js", "index.js", "server.ts", "src/index.ts", "src/server.ts", "src/app.ts"].find((f) => ctx.readText(f) !== null);
    const ev = new Evidence()
      .add("express is a dependency", 40)
      .add("a dev or start script exists", 20)
      .addIf(entry, `${entry} exists`, 10)
      .addIf(dependsOn(ctx, "next"), "next is a dependency, so Next.js owns the app", -60)
      .addIf(dependsOn(ctx, "@nestjs/core"), "NestJS owns the app (it uses express internally)", -40);
    if (ev.confidence < MIN) return null;
    return nodeResult(ctx, { id: "express", displayName: "Express", tier: "tier1", evidence: ev, ports: [3001], scripts: ["dev", "start"], commandId: "express-start" });
  },
};
