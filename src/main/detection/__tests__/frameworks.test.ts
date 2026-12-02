import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { buildProjectContext } from "../contextBuilder";
import { allDetectors, tier1Detectors } from "../detectors";
import { tier2Detectors } from "../detectors/tier2";
import { canSymlink } from "../../security/__tests__/helpers";
import { commandsOf, detect, mkProject, pkg } from "./helpers";

const WIN = process.platform === "win32";

/** Sums the "(+N)" / "(-N)" points in a reasons list, as the engine does. */
const pointsFromReasons = (reasons: string[]) => reasons.map((r) => r.match(/\(([+-]\d+)\)$/)).filter(Boolean).reduce((s, m) => s + Number(m![1]), 0);

describe("Tier 1 frameworks: detection, commands and explanation", () => {
  const cases: { name: string; files: Record<string, string | object>; id: string; display?: string; ports: number[]; install: [string, string[]]; start: [string, string[]]; reason: RegExp; minConf: number }[] = [
    { name: "React + Vite", id: "react-vite", ports: [5173], files: { ...pkg({ dependencies: { react: "^18" }, devDependencies: { vite: "^5" }, scripts: { dev: "vite" } }), "vite.config.ts": "export default {}" }, install: ["npm", ["install"]], start: ["npm", ["run", "dev"]], reason: /react is a dependency/, minConf: 90 },
    { name: "Next.js", id: "nextjs", ports: [3000], files: { ...pkg({ dependencies: { next: "14", react: "18" }, scripts: { dev: "next dev" } }), "next.config.js": "module.exports={}" }, install: ["npm", ["install"]], start: ["npm", ["run", "dev"]], reason: /scripts\.dev runs next/, minConf: 90 },
    { name: "Vue + Vite", id: "vue", display: "Vue + Vite", ports: [5173], files: { ...pkg({ dependencies: { vue: "3" }, devDependencies: { vite: "5" }, scripts: { dev: "vite" } }), "vite.config.js": "export default {}", "src/App.vue": "<template/>" }, install: ["npm", ["install"]], start: ["npm", ["run", "dev"]], reason: /vite is configured/, minConf: 70 },
    { name: "Vue CLI", id: "vue", display: "Vue (Vue CLI)", ports: [8080], files: pkg({ dependencies: { vue: "2" }, devDependencies: { "@vue/cli-service": "5" }, scripts: { serve: "vue-cli-service serve" } }), install: ["npm", ["install"]], start: ["npm", ["run", "serve"]], reason: /@vue\/cli-service/, minConf: 70 },
    { name: "Angular", id: "angular", ports: [4200], files: { ...pkg({ dependencies: { "@angular/core": "17" }, devDependencies: { "@angular/cli": "17" }, scripts: { start: "ng serve" } }), "angular.json": "{}" }, install: ["npm", ["install"]], start: ["npm", ["run", "start"]], reason: /angular\.json/, minConf: 85 },
    { name: "Express", id: "express", ports: [3001], files: { ...pkg({ dependencies: { express: "4" }, scripts: { start: "node server.js" } }), "server.js": "require('express')" }, install: ["npm", ["install"]], start: ["npm", ["run", "start"]], reason: /express is a dependency/, minConf: 60 },
    { name: "NestJS (with express as a transitive dep)", id: "nestjs", ports: [3000], files: { ...pkg({ dependencies: { "@nestjs/core": "10", express: "4" }, scripts: { "start:dev": "nest start --watch" } }), "nest-cli.json": "{}" }, install: ["npm", ["install"]], start: ["npm", ["run", "start:dev"]], reason: /nest-cli\.json/, minConf: 70 },
    { name: "FastAPI", id: "fastapi", ports: [8000], files: { "requirements.txt": "fastapi\nuvicorn\n", "main.py": "from fastapi import FastAPI\napp = FastAPI()\n" }, install: ["python", ["-m", "venv", ".venv"]], start: [WIN ? ".venv\\Scripts\\uvicorn" : ".venv/bin/uvicorn", ["main:app", "--reload"]], reason: /main\.py creates FastAPI\(\)/, minConf: 85 },
    { name: "Django", id: "django", ports: [8000], files: { "requirements.txt": "Django==5.0\n", "manage.py": "os.environ.setdefault('DJANGO_SETTINGS_MODULE','x.settings')" }, install: ["python", ["-m", "venv", ".venv"]], start: [WIN ? ".venv\\Scripts\\python" : ".venv/bin/python", ["manage.py", "runserver"]], reason: /DJANGO_SETTINGS_MODULE/, minConf: 85 },
    { name: "Flask", id: "flask", ports: [5000], files: { "requirements.txt": "flask\nflask-cors\n", "app.py": "from flask import Flask\napp = Flask(__name__)\n" }, install: ["python", ["-m", "venv", ".venv"]], start: [WIN ? ".venv\\Scripts\\python" : ".venv/bin/python", ["-m", "flask", "--app", "app", "run", "--debug", "--port", "5000"]], reason: /app\.py creates Flask\(\)/, minConf: 70 },
    { name: "Streamlit", id: "streamlit", ports: [8501], files: { "requirements.txt": "streamlit\n", "app.py": "import streamlit as st\n" }, install: ["python", ["-m", "venv", ".venv"]], start: [WIN ? ".venv\\Scripts\\python" : ".venv/bin/python", ["-m", "streamlit", "run", "app.py", "--server.headless", "true", "--server.port", "8501"]], reason: /app\.py imports streamlit/, minConf: 75 },
  ];

  it.each(cases)("$name", (c) => {
    const dir = mkProject(c.files);
    const { out, install, start } = commandsOf(dir);
    const r = out.result!;
    expect(r.frameworkId).toBe(c.id);
    if (c.display) expect(r.displayName).toBe(c.display);
    expect(r.tier).toBe("tier1");
    expect(r.defaultPorts).toEqual(c.ports);
    expect(r.confidence).toBeGreaterThanOrEqual(c.minConf);
    expect(r.reasons.some((x) => c.reason.test(x))).toBe(true);
    expect([install[0].command, install[0].args]).toEqual(c.install);
    expect([start[0].command, start[0].args]).toEqual(c.start);
    expect(start).toHaveLength(1);
  });

  it("every reason carries its points and they add up to the reported confidence (explainable)", () => {
    for (const c of cases) {
      const r = commandsOf(mkProject(c.files)).out.result!;
      expect(Math.min(99, Math.max(0, pointsFromReasons(r.reasons))), c.name).toBe(r.confidence);
    }
  });

  it("Spring Boot with Maven, Gradle (groovy) and Gradle (kts), using the project's wrapper when present", () => {
    const mvn = commandsOf(mkProject({ "pom.xml": "<dependency><artifactId>spring-boot-starter-web</artifactId></dependency>", mvnw: "#!/bin/sh" }));
    expect(mvn.out.result).toMatchObject({ frameworkId: "spring-boot", displayName: "Spring Boot (Maven)", tier: "tier1", defaultPorts: [8080] });
    expect(mvn.start[0]).toMatchObject({ command: WIN ? "mvnw.cmd" : "./mvnw", args: ["spring-boot:run"] });
    expect(mvn.install).toEqual([]);

    const gradle = commandsOf(mkProject({ "build.gradle": "plugins { id 'org.springframework.boot' version '3.2.0' }", gradlew: "x" }));
    expect(gradle.out.result?.displayName).toBe("Spring Boot (Gradle)");
    expect(gradle.start[0]).toMatchObject({ command: WIN ? "gradlew.bat" : "./gradlew", args: ["bootRun"] });

    const kts = commandsOf(mkProject({ "build.gradle.kts": 'plugins { id("org.springframework.boot") version "3.2.0" }' }));
    expect(kts.start[0]).toMatchObject({ command: "gradle", args: ["bootRun"] });
  });

  it("Docker Compose is Tier 1 but only a fallback: it never hides real application code", () => {
    const only = commandsOf(mkProject({ "compose.yaml": "services:\n  web:\n    image: nginx\n" }));
    expect(only.out.result).toMatchObject({ frameworkId: "docker-compose", tier: "tier1" });
    expect(only.start[0]).toMatchObject({ command: "docker", args: ["compose", "up"], stopCommand: { command: "docker", args: ["compose", "down"] } });
    const withApp = detect({ ...pkg({ dependencies: { react: "18" }, devDependencies: { vite: "5" }, scripts: { dev: "vite" } }), "vite.config.ts": "", "docker-compose.yml": "services: {}" });
    expect(withApp.result?.frameworkId).toBe("react-vite");
  });

  it("reports the port from the project's own script or vite config instead of assuming the default", () => {
    expect(detect({ ...pkg({ dependencies: { react: "18" }, devDependencies: { vite: "5" }, scripts: { dev: "vite --port 3005" } }), "vite.config.ts": "" }).result?.defaultPorts).toEqual([3005]);
    expect(detect({ ...pkg({ dependencies: { react: "18" }, devDependencies: { vite: "5" }, scripts: { dev: "vite" } }), "vite.config.ts": "export default { server: { port: 4000 } }" }).result?.defaultPorts).toEqual([4000]);
    expect(detect({ ...pkg({ dependencies: { next: "14" }, scripts: { dev: "next dev -p 3100" } }) }).result?.defaultPorts).toEqual([3100]);
  });

  it("falls back to the locally installed framework CLI when there is no dev script, and says so", () => {
    const c = commandsOf(mkProject({ ...pkg({ dependencies: { next: "14" } }), "next.config.js": "" }));
    expect(c.start[0]).toMatchObject({ command: "npx", args: ["--no-install", "next", "dev"] });
    expect(c.out.result?.warnings.join(" ")).toMatch(/No dev script/);
  });
});

describe("what is NOT detected (no guessing from names or mentions)", () => {
  it("an empty folder named after a framework is not that framework", () => {
    expect(detect({ "README.md": "react vite fastapi django" }, "react-vite-fastapi-app").result).toBeNull();
  });
  it("package-name look-alikes do not count: flask-cors is not flask, fastapi-users is not fastapi", () => {
    expect(detect({ "requirements.txt": "flask-cors\nfastapi-users\n" }).result).toBeNull();
  });
  it("react without vite is not React + Vite (and the generic Node fallback makes no framework claim)", () => {
    const r = detect({ ...pkg({ dependencies: { react: "18" }, scripts: { dev: "node x.js" } }) }).result;
    expect(r?.frameworkId).toBe("node-script");
    expect(r?.tier).toBe("tier3");
  });
  it("Django needs manage.py; a requirements line alone is not enough", () => {
    expect(detect({ "requirements.txt": "django\n" }).result).toBeNull();
  });
  it("an Express dependency without a start script is not an Express app", () => {
    expect(detect(pkg({ dependencies: { express: "4" } })).result).toBeNull();
  });
  it("Maven without spring-boot is not Spring Boot, and is not claimed at all unless it can be run", () => {
    expect(detect({ "pom.xml": "<project><artifactId>lib</artifactId></project>" }).result).toBeNull();
    expect(detect({ "pom.xml": "<plugin><artifactId>exec-maven-plugin</artifactId></plugin>" }).result).toMatchObject({ frameworkId: "jvm-generic", tier: "tier2" });
  });
  it("vite as a devDependency of a Next.js app (for tests) does not turn it into React + Vite", () => {
    const r = detect({ ...pkg({ dependencies: { next: "14", react: "18" }, devDependencies: { vite: "5", "@vitejs/plugin-react": "4" }, scripts: { dev: "next dev" } }), "next.config.js": "", "vite.config.ts": "" }).result;
    expect(r?.frameworkId).toBe("nextjs");
  });
  it("a Nuxt app is Nuxt (Tier 2), not plain Vue", () => {
    const r = detect({ ...pkg({ dependencies: { nuxt: "3", vue: "3" }, scripts: { dev: "nuxt dev" } }), "nuxt.config.ts": "" }).result;
    expect(r).toMatchObject({ frameworkId: "nuxt", tier: "tier2" });
  });
  it.skipIf(!canSymlink())("a package.json reached through a symlink is never read", () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "sgout-"));
    fs.writeFileSync(path.join(outside, "package.json"), JSON.stringify({ dependencies: { react: "1" }, devDependencies: { vite: "1" }, scripts: { dev: "vite" } }));
    const dir = mkProject({});
    fs.symlinkSync(path.join(outside, "package.json"), path.join(dir, "package.json"));
    expect(buildProjectContext(dir).packageJson).toBeNull();
  });
});

describe("conflicting signals", () => {
  it("close scores in one ecosystem are reported on the winner, deterministically", () => {
    const files = pkg({ dependencies: { react: "18", vue: "3" }, devDependencies: { vite: "5" }, scripts: { dev: "vite" } });
    const a = detect(files).result!;
    const b = detect(files).result!;
    expect(a.frameworkId).toBe(b.frameworkId);
    expect(a.warnings.join(" ")).toMatch(/Conflicting signals: .* vs .*/);
  });
  it("clear winners produce no conflict warning", () => {
    const r = detect({ ...pkg({ dependencies: { react: "18" }, devDependencies: { vite: "5" }, scripts: { dev: "vite" } }), "vite.config.ts": "", "index.html": "" }).result!;
    expect(r.warnings.filter((w) => /Conflicting/.test(w))).toEqual([]);
  });
  it("a frontend and a backend in the same folder become one composite with both explained", () => {
    const r = detect({ ...pkg({ dependencies: { react: "18" }, devDependencies: { vite: "5" }, scripts: { dev: "vite" } }), "vite.config.ts": "", "requirements.txt": "fastapi\nuvicorn\n", "main.py": "app = FastAPI()" }).result!;
    expect(r.frameworkId).toBe("react-vite+fastapi");
    expect(r.reasons.some((x) => x.startsWith("React + Vite: "))).toBe(true);
    expect(r.reasons.some((x) => x.startsWith("FastAPI: "))).toBe(true);
  });
});

describe("tiers are clearly separated", () => {
  it("tier 1 detectors produce tier1 (or tier3 fallbacks), tier 2 detectors produce tier2, ids never overlap", () => {
    const t1 = new Set(tier1Detectors.map((d) => d.id));
    const t2 = new Set(tier2Detectors.map((d) => d.id));
    expect([...t1].filter((id) => t2.has(id))).toEqual([]);
    expect(allDetectors.length).toBe(tier1Detectors.length + tier2Detectors.length + 2);
    void buildProjectContext;
  });

  const tier2: { name: string; files: Record<string, string | object>; id: string; install?: [string, string[]]; start: [string, string[]] }[] = [
    { name: "SvelteKit", id: "sveltekit", files: { ...pkg({ devDependencies: { "@sveltejs/kit": "2", vite: "5" }, scripts: { dev: "vite dev" } }), "svelte.config.js": "" }, install: ["npm", ["install"]], start: ["npm", ["run", "dev"]] },
    { name: "Svelte + Vite", id: "svelte", files: pkg({ dependencies: { svelte: "4" }, devDependencies: { vite: "5" }, scripts: { dev: "vite" } }), install: ["npm", ["install"]], start: ["npm", ["run", "dev"]] },
    { name: "Nuxt", id: "nuxt", files: { ...pkg({ dependencies: { nuxt: "3" }, scripts: { dev: "nuxt dev" } }), "nuxt.config.ts": "" }, install: ["npm", ["install"]], start: ["npm", ["run", "dev"]] },
    { name: "generic Vite", id: "vite", files: { ...pkg({ devDependencies: { vite: "5" }, scripts: { dev: "vite" } }), "vite.config.js": "" }, install: ["npm", ["install"]], start: ["npm", ["run", "dev"]] },
    { name: "Gradio", id: "gradio", files: { "requirements.txt": "gradio\n", "app.py": "import gradio as gr" }, install: ["python", ["-m", "venv", ".venv"]], start: [WIN ? ".venv\\Scripts\\python" : ".venv/bin/python", ["app.py"]] },
    { name: "Go", id: "go", files: { "go.mod": "module x", "main.go": "package main" }, start: ["go", ["run", "."]] },
    { name: "Rust", id: "rust", files: { "Cargo.toml": "[package]", "src/main.rs": "fn main(){}" }, start: ["cargo", ["run"]] },
    { name: "Laravel", id: "laravel", files: { "composer.json": '{"require":{"laravel/framework":"^11"}}', artisan: "#!/usr/bin/env php" }, install: ["composer", ["install"]], start: ["php", ["artisan", "serve"]] },
    { name: "ASP.NET Core", id: "aspnet", files: { "App.csproj": '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>', "Program.cs": "" }, install: ["dotnet", ["restore"]], start: ["dotnet", ["run"]] },
    { name: "Ruby on Rails", id: "rails", files: { Gemfile: 'source "https://rubygems.org"\ngem "rails", "~> 7"', "config/routes.rb": "" }, install: ["bundle", ["install"]], start: [WIN ? "ruby" : "./bin/rails", WIN ? ["bin/rails", "server"] : ["server"]] },
    { name: "Dockerfile", id: "dockerfile", files: { Dockerfile: "FROM node\nEXPOSE 8080\n" }, install: ["docker", ["build", "-t", expect.stringMatching(/^sgstarter-/) as never, "."]], start: ["docker", ["run", "--rm", "--name", expect.any(String) as never, "-p", "8080:8080", expect.any(String) as never]] },
    { name: "Java (Gradle application plugin)", id: "jvm-generic", files: { "build.gradle": "plugins { id 'application' }" }, start: ["gradle", ["run"]] },
  ];
  it.each(tier2)("$name is detected as EXPERIMENTAL with correct commands", (c) => {
    const { out, install, start } = commandsOf(mkProject(c.files));
    const r = out.result!;
    expect(r.frameworkId).toBe(c.id);
    expect(r.tier).toBe("tier2");
    expect(r.warnings.join(" ")).toMatch(/Experimental/i);
    expect([start[0].command, start[0].args]).toEqual(c.start);
    if (c.install) expect([install[0].command, install[0].args]).toEqual(c.install);
    else expect(install).toEqual([]);
  });

  it("Tier 3 fallbacks only apply when nothing else matches and make no framework claim", () => {
    const node = detect(pkg({ scripts: { start: "node x.js" } })).result!;
    expect(node).toMatchObject({ frameworkId: "node-script", tier: "tier3", confidence: 35 }); // 30 for the script + 5 for it being defined
    const py = detect({ "main.py": "print(1)" }).result!;
    expect(py).toMatchObject({ frameworkId: "python-script", tier: "tier3" });
  });
});
