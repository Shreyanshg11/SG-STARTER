import * as path from "node:path";
import type { DetectionResult, FrameworkDetector, ProjectContext } from "../../../shared/types";
import { dependsOn, firstEntryStartingWith, hasEntry } from "../contextBuilder";
import { Evidence } from "../evidence";
import { pyDeclares, pyScript } from "../pythonTooling";
import { findPyEntry, nodeResult, pythonResult, simpleResult } from "./common";
import { SPRING_BOOT, jvmBuild, wrapperOrTool } from "./jvm";

/**
 * EXPERIMENTAL (tier 2). Detection and generated commands are tested; launching these projects end to end is not
 * verified. Anything that installs or builds code goes through the same trust and install-script policy as tier 1.
 */
const MIN = 40;
const WIN = process.platform === "win32";
const EXPERIMENTAL = "Experimental support: detection is tested, but starting this kind of project has not been verified.";

export const svelteKitDetector: FrameworkDetector = {
  id: "sveltekit", displayName: "SvelteKit", priority: 9,
  detect(ctx): DetectionResult | null {
    if (!dependsOn(ctx, "@sveltejs/kit")) return null;
    const ev = new Evidence().add("@sveltejs/kit is a dependency", 55).addIf(firstEntryStartingWith(ctx, "svelte.config"), "svelte.config.* is present", 25).addIf(dependsOn(ctx, "vite"), "vite is a dependency", 10);
    return nodeResult(ctx, { id: "sveltekit", displayName: "SvelteKit", tier: "tier2", evidence: ev, ports: [5173], scripts: ["dev"], exec: { bin: "vite", args: ["dev"] }, commandId: "sveltekit-dev", warnings: [EXPERIMENTAL] });
  },
};

export const svelteViteDetector: FrameworkDetector = {
  id: "svelte", displayName: "Svelte + Vite", priority: 8,
  detect(ctx): DetectionResult | null {
    if (!dependsOn(ctx, "svelte") || dependsOn(ctx, "@sveltejs/kit")) return null;
    const ev = new Evidence().add("svelte is a dependency", 40).addIf(dependsOn(ctx, "vite"), "vite is a dependency", 20).addIf(firstEntryStartingWith(ctx, "vite.config"), "vite.config.* is present", 15).addIf(firstEntryStartingWith(ctx, "svelte.config"), "svelte.config.* is present", 10);
    if (ev.confidence < MIN) return null;
    return nodeResult(ctx, { id: "svelte", displayName: "Svelte + Vite", tier: "tier2", evidence: ev, ports: [5173], scripts: ["dev"], exec: { bin: "vite", args: [] }, commandId: "svelte-dev", warnings: [EXPERIMENTAL] });
  },
};

export const nuxtDetector: FrameworkDetector = {
  id: "nuxt", displayName: "Nuxt", priority: 9,
  detect(ctx): DetectionResult | null {
    if (!dependsOn(ctx, "nuxt")) return null;
    const ev = new Evidence().add("nuxt is a dependency", 55).addIf(firstEntryStartingWith(ctx, "nuxt.config"), "nuxt.config.* is present", 30);
    return nodeResult(ctx, { id: "nuxt", displayName: "Nuxt", tier: "tier2", evidence: ev, ports: [3000], scripts: ["dev"], exec: { bin: "nuxt", args: ["dev"] }, commandId: "nuxt-dev", warnings: [EXPERIMENTAL] });
  },
};

export const viteGenericDetector: FrameworkDetector = {
  id: "vite", displayName: "Vite", priority: 3,
  detect(ctx): DetectionResult | null {
    const cfg = firstEntryStartingWith(ctx, "vite.config");
    if (!dependsOn(ctx, "vite") && !cfg) return null;
    const ev = new Evidence()
      .addIf(dependsOn(ctx, "vite"), "vite is a dependency", 40).addIf(cfg, `${cfg} is present`, 30)
      .addIf(["react", "vue", "svelte", "@sveltejs/kit", "next", "nuxt", "@angular/core"].some((d) => dependsOn(ctx, d)), "a UI framework is also present, a more specific detector should win", -50);
    if (ev.confidence < MIN) return null;
    return nodeResult(ctx, { id: "vite", displayName: "Vite", tier: "tier2", evidence: ev, ports: [5173], scripts: ["dev"], exec: { bin: "vite", args: [] }, commandId: "vite-dev", warnings: [EXPERIMENTAL] });
  },
};

export const gradioDetector: FrameworkDetector = {
  id: "gradio", displayName: "Gradio", priority: 8,
  detect(ctx): DetectionResult | null {
    if (!pyDeclares(ctx, "gradio")) return null;
    const entry = findPyEntry(ctx, /^\s*(import gradio|from gradio)/m, ["demo.py", "gradio_app.py"]);
    const file = entry?.file ?? "app.py";
    const ev = new Evidence().add("gradio is a declared dependency", 50).addIf(entry, `${entry?.file} imports gradio`, 30);
    return pythonResult(ctx, { id: "gradio", displayName: "Gradio", tier: "tier2", evidence: ev, ports: [7860], warnings: [EXPERIMENTAL], build: (d) => ({ id: "gradio-run", label: `python ${file}`, ...pyScript(d, file) }) });
  },
};

export const goDetector: FrameworkDetector = {
  id: "go", displayName: "Go", priority: 4,
  detect(ctx): DetectionResult | null {
    if (!hasEntry(ctx, "go.mod")) return null;
    const ev = new Evidence().add("go.mod is present", 60).addIf(hasEntry(ctx, "main.go") || hasEntry(ctx, "cmd"), "main.go or cmd/ is present", 15);
    return simpleResult({ id: "go", displayName: "Go", tier: "tier2", ecosystem: "go", evidence: ev, ports: [8080], install: [], start: [{ id: "go-run", label: "go run .", command: "go", args: ["run", "."] }], warnings: [EXPERIMENTAL] });
  },
};

export const rustDetector: FrameworkDetector = {
  id: "rust", displayName: "Rust", priority: 4,
  detect(ctx): DetectionResult | null {
    if (!hasEntry(ctx, "Cargo.toml")) return null;
    const ev = new Evidence().add("Cargo.toml is present", 60).addIf(ctx.readText("src/main.rs") !== null, "src/main.rs exists", 15);
    return simpleResult({ id: "rust", displayName: "Rust", tier: "tier2", ecosystem: "rust", evidence: ev, ports: [], install: [], start: [{ id: "cargo-run", label: "cargo run", command: "cargo", args: ["run"] }], warnings: [EXPERIMENTAL, "cargo run executes the project's build.rs."] });
  },
};

export const laravelDetector: FrameworkDetector = {
  id: "laravel", displayName: "Laravel", priority: 8,
  detect(ctx): DetectionResult | null {
    if (!/"laravel\/framework"/.test(ctx.readText("composer.json") ?? "")) return null;
    const ev = new Evidence().add("composer.json requires laravel/framework", 55).addIf(hasEntry(ctx, "artisan"), "artisan is present", 30);
    return simpleResult({
      id: "laravel", displayName: "Laravel", tier: "tier2", ecosystem: "php", evidence: ev, ports: [8000],
      install: [{ id: "composer-install", label: "Install packages (composer)", command: "composer", args: ["install"] }],
      start: [{ id: "artisan-serve", label: "php artisan serve", command: "php", args: ["artisan", "serve"] }],
      warnings: [EXPERIMENTAL, "Laravel needs a .env with APP_KEY (php artisan key:generate)."],
    });
  },
};

export const aspnetDetector: FrameworkDetector = {
  id: "aspnet", displayName: "ASP.NET Core", priority: 8,
  detect(ctx): DetectionResult | null {
    const proj = ctx.entries.find((e) => e.toLowerCase().endsWith(".csproj"));
    if (!proj || !/Microsoft\.NET\.Sdk\.Web/.test(ctx.readText(proj) ?? "")) return null;
    const ev = new Evidence().add(`${proj} uses Microsoft.NET.Sdk.Web`, 60).addIf(ctx.readText("Program.cs") !== null, "Program.cs exists", 15);
    return simpleResult({
      id: "aspnet", displayName: "ASP.NET Core", tier: "tier2", ecosystem: "dotnet", evidence: ev, ports: [5000],
      install: [{ id: "dotnet-restore", label: "Restore packages (dotnet restore)", command: "dotnet", args: ["restore"] }],
      start: [{ id: "dotnet-run", label: "dotnet run", command: "dotnet", args: ["run"] }], warnings: [EXPERIMENTAL],
    });
  },
};

export const railsDetector: FrameworkDetector = {
  id: "rails", displayName: "Ruby on Rails", priority: 8,
  detect(ctx): DetectionResult | null {
    if (!/^\s*gem\s+["']rails["']/m.test(ctx.readText("Gemfile") ?? "")) return null;
    const ev = new Evidence().add("Gemfile lists rails", 45).addIf(ctx.readText("config/routes.rb") !== null, "config/routes.rb exists", 30).addIf(ctx.readText("bin/rails") !== null, "bin/rails exists", 10);
    return simpleResult({
      id: "rails", displayName: "Ruby on Rails", tier: "tier2", ecosystem: "ruby", evidence: ev, ports: [3000],
      install: [{ id: "bundle-install", label: "Install gems (bundle install)", command: "bundle", args: ["install"] }],
      start: [WIN ? { id: "rails-server", label: "ruby bin/rails server", command: "ruby", args: ["bin/rails", "server"] } : { id: "rails-server", label: "bin/rails server", command: "./bin/rails", args: ["server"] }],
      warnings: [EXPERIMENTAL],
    });
  },
};

const slug = (p: string) => (path.basename(p).toLowerCase().replace(/[^a-z0-9_.-]+/g, "-").replace(/^[^a-z0-9]+/, "") || "app").slice(0, 40);

/** A Dockerfile with no compose file: build the image, then run it. */
export const dockerfileDetector: FrameworkDetector = {
  id: "dockerfile", displayName: "Dockerfile", priority: 2,
  detect(ctx): DetectionResult | null {
    if (!hasEntry(ctx, "Dockerfile") || ["docker-compose.yml", "docker-compose.yaml", "compose.yml", "compose.yaml"].some((n) => hasEntry(ctx, n))) return null;
    const expose = Number((ctx.readText("Dockerfile") ?? "").match(/^\s*EXPOSE\s+(\d{2,5})/im)?.[1]);
    const port = expose >= 1 && expose <= 65535 ? expose : null;
    const name = `sgstarter-${slug(ctx.path)}`;
    const ev = new Evidence().add("Dockerfile is present", 45).addIf(port, `Dockerfile exposes port ${port}`, 10);
    return simpleResult({
      id: "dockerfile", displayName: "Dockerfile", tier: "tier2", ecosystem: "container", evidence: ev, ports: port ? [port] : [],
      install: [{ id: "docker-build", label: "Build image (docker build)", command: "docker", args: ["build", "-t", name, "."] }],
      start: [{ id: "docker-run", label: "docker run", command: "docker", args: ["run", "--rm", "--name", name, ...(port ? ["-p", `${port}:${port}`] : []), name], stopCommand: { command: "docker", args: ["stop", name] } }],
      warnings: [EXPERIMENTAL],
    });
  },
};

/** Maven / Gradle applications that are not Spring Boot. Only claimed when there is a real way to run them. */
export const jvmGenericDetector: FrameworkDetector = {
  id: "jvm-generic", displayName: "Java (Maven/Gradle)", priority: 3,
  detect(ctx: ProjectContext): DetectionResult | null {
    const build = jvmBuild(ctx);
    if (!build || SPRING_BOOT.test(build.text)) return null;
    const runnable = build.tool === "maven" ? /exec-maven-plugin/.test(build.text) : /(id\s*\(?\s*["']application["']|apply\s+plugin:\s*["']application["'])/.test(build.text);
    if (!runnable) return null;
    const command = wrapperOrTool(build.tool, (n) => hasEntry(ctx, n));
    const ev = new Evidence().add(build.tool === "maven" ? "pom.xml configures exec-maven-plugin" : "build file applies the application plugin", 50);
    return simpleResult({
      id: "jvm-generic", displayName: build.tool === "maven" ? "Java (Maven)" : "Java (Gradle)", tier: "tier2", ecosystem: "jvm", evidence: ev, ports: [], install: [],
      start: [{ id: "jvm-run", label: build.tool === "maven" ? "mvn exec:java" : "gradle run", command, args: [build.tool === "maven" ? "exec:java" : "run"] }], warnings: [EXPERIMENTAL],
    });
  },
};

export const tier2Detectors: FrameworkDetector[] = [
  svelteKitDetector, svelteViteDetector, nuxtDetector, viteGenericDetector, gradioDetector, goDetector, rustDetector,
  laravelDetector, aspnetDetector, railsDetector, dockerfileDetector, jvmGenericDetector,
];
