import { describe, it, expect } from "vitest";
import { applyPort, strategyFor } from "../portStrategy";
import type { StartCommand } from "../../../shared/types";

const cmd = (id: string, command: string, args: string[], extra: Partial<StartCommand> = {}): StartCommand => ({ id, label: id, command, args, ...extra });

describe("how each framework is told its port", () => {
  it.each([
    ["vite-dev", "arg"], ["next-dev", "arg"], ["ng-serve", "arg"], ["uvicorn-dev", "arg"], ["django-runserver", "arg"], ["flask-run", "arg"], ["streamlit-run", "arg"], ["spring-run", "arg"],
    ["nest-dev", "env"], ["express-start", "env"], ["node-start", "env"], ["gradio-run", "env"], ["go-run", "env"],
    ["compose-up", "none"], ["docker-run", "none"],
  ])("%s → %s", (id, how) => expect(strategyFor(cmd(id, "x", []))).toBe(how));

  it("user-edited commands are classified from the command line itself", () => {
    expect(strategyFor(cmd("custom-1", "npx", ["vite", "--host"]))).toBe("arg");
    expect(strategyFor(cmd("custom-2", "docker", ["compose", "up"]))).toBe("none");
    expect(strategyFor(cmd("custom-3", "node", ["server.js"]))).toBe("env");
  });
});

describe("applyPort", () => {
  it("npm needs `--` before options for the script; pnpm, yarn and bun forward them directly", () => {
    expect(applyPort(cmd("vite-dev", "npm", ["run", "dev"]), 5174).command.args).toEqual(["run", "dev", "--", "--port", "5174"]);
    expect(applyPort(cmd("vite-dev", "npm", ["run", "dev", "--", "--host"]), 5174).command.args).toEqual(["run", "dev", "--", "--host", "--port", "5174"]);
    for (const pm of ["pnpm", "yarn", "bun"]) expect(applyPort(cmd("vite-dev", pm, ["run", "dev"]), 5174).command.args).toEqual(["run", "dev", "--port", "5174"]);
  });
  it("the CLI-fallback forms (npx / pnpm exec / yarn / bun x) take --port directly", () => {
    expect(applyPort(cmd("vite-dev", "npx", ["--no-install", "vite"]), 5174).command.args).toEqual(["--no-install", "vite", "--port", "5174"]);
    expect(applyPort(cmd("next-dev", "pnpm", ["exec", "next", "dev"]), 3100).command.args).toEqual(["exec", "next", "dev", "--port", "3100"]);
    expect(applyPort(cmd("ng-serve", "yarn", ["ng", "serve"]), 4300).command.args).toEqual(["ng", "serve", "--port", "4300"]);
  });
  it("an existing port option is REPLACED, never duplicated", () => {
    expect(applyPort(cmd("flask-run", ".venv/bin/python", ["-m", "flask", "--app", "app", "run", "--debug", "--port", "5000"]), 5001).command.args).toEqual(["-m", "flask", "--app", "app", "run", "--debug", "--port", "5001"]);
    expect(applyPort(cmd("streamlit-run", "python", ["-m", "streamlit", "run", "app.py", "--server.port", "8501"]), 8502).command.args.filter((a) => a === "--server.port")).toHaveLength(1);
    expect(applyPort(cmd("uvicorn-dev", ".venv/bin/uvicorn", ["main:app", "--port", "8000"]), 8001).command.args).toEqual(["main:app", "--port", "8001"]);
  });
  it("uvicorn through uv, Poetry or pipenv still gets the option", () => {
    expect(applyPort(cmd("uvicorn-dev", "uv", ["run", "--no-sync", "uvicorn", "main:app", "--reload"]), 8001).command.args).toEqual(["run", "--no-sync", "uvicorn", "main:app", "--reload", "--port", "8001"]);
    expect(applyPort(cmd("uvicorn-dev", "poetry", ["run", "uvicorn", "main:app"]), 8001).command.args.slice(-2)).toEqual(["--port", "8001"]);
  });
  it("Django: adds, or replaces, the runserver port", () => {
    expect(applyPort(cmd("django-runserver", "python", ["manage.py", "runserver"]), 8001).command.args).toEqual(["manage.py", "runserver", "8001"]);
    expect(applyPort(cmd("django-runserver", "python", ["manage.py", "runserver", "8000"]), 8001).command.args).toEqual(["manage.py", "runserver", "8001"]);
    expect(applyPort(cmd("django-runserver", "python", ["manage.py", "runserver", "0.0.0.0:8000"]), 8001).command.args).toEqual(["manage.py", "runserver", "8001"]);
  });
  it("Spring Boot (Maven and Gradle), applied twice, stays a single argument", () => {
    const once = applyPort(cmd("spring-run", "./mvnw", ["spring-boot:run"]), 8081).command;
    expect(once.args).toEqual(["spring-boot:run", "-Dspring-boot.run.arguments=--server.port=8081"]);
    expect(applyPort(once, 8082).command.args).toEqual(["spring-boot:run", "-Dspring-boot.run.arguments=--server.port=8082"]);
    expect(applyPort(cmd("spring-run", "./gradlew", ["bootRun"]), 8081).command.args).toEqual(["bootRun", "--args=--server.port=8081"]);
  });
  it("NestJS and Express read PORT: no --port option is added (the Nest CLI would reject it)", () => {
    const nest = applyPort(cmd("nest-dev", "npm", ["run", "start:dev"]), 3001);
    expect(nest.command.args).toEqual(["run", "start:dev"]);
    expect(nest.command.env).toEqual({ PORT: "3001" });
    expect(applyPort(cmd("express-start", "pnpm", ["run", "start"], { env: { A: "1" } }), 3002).command.env).toEqual({ A: "1", PORT: "3002" });
    expect(applyPort(cmd("gradio-run", "python", ["app.py"]), 7861).command.env).toEqual({ GRADIO_SERVER_PORT: "7861" });
  });
  it("containers are not rewritten (Docker publishes the ports)", () => {
    const c = cmd("compose-up", "docker", ["compose", "up"]);
    expect(applyPort(c, 9000)).toEqual({ command: c, how: "none" });
  });
  it("only digits ever reach a command line or the environment, and the input is not mutated", () => {
    const c = cmd("vite-dev", "npm", ["run", "dev"]);
    const out = applyPort(c, 3000.7).command;
    expect(out.args.at(-1)).toBe("3000");
    expect(c.args).toEqual(["run", "dev"]);
    expect(applyPort(cmd("nest-dev", "npm", ["run", "x"]), 4000.9).command.env?.PORT).toBe("4000");
  });
});
