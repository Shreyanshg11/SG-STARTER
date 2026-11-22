import type { StartCommand } from "../../shared/types";

/** How a dev server is told which port to use: a command-line option, an environment variable, or not at all. */
export type PortStrategy = "arg" | "env" | "none";

const BY_ID: Record<string, PortStrategy> = {
  "vite-dev": "arg", "next-dev": "arg", "vue-dev": "arg", "ng-serve": "arg", "svelte-dev": "arg", "sveltekit-dev": "arg", "nuxt-dev": "arg",
  "uvicorn-dev": "arg", "django-runserver": "arg", "flask-run": "arg", "streamlit-run": "arg", "spring-run": "arg", "artisan-serve": "arg", "rails-server": "arg",
  // These read PORT from the environment; passing --port to them would be an unknown option (NestJS CLI) or ignored.
  "nest-dev": "env", "express-start": "env", "node-start": "env", "python-run": "env", "go-run": "env", "dotnet-run": "env", "cargo-run": "env", "jvm-run": "env",
  "gradio-run": "env",
  // Container ports are published by Docker, not chosen by the process inside.
  "compose-up": "none", "docker-run": "none",
};

export function strategyFor(cmd: StartCommand): PortStrategy {
  if (BY_ID[cmd.id]) return BY_ID[cmd.id];
  const full = [cmd.command, ...cmd.args].join(" ").toLowerCase();
  if (/\bdocker\b/.test(full)) return "none";
  if (/\b(vite|next|ng serve|vue-cli-service|nuxt|uvicorn|flask|streamlit|runserver|spring-boot:run|bootrun|artisan serve|rails server)\b/.test(full)) return "arg";
  return "env";
}

const baseName = (c: string) => c.split(/[\\/]/).pop()!.toLowerCase().replace(/\.(cmd|bat|exe)$/, "");
const setOption = (args: string[], flag: string, value: string): string[] => {
  const i = args.indexOf(flag);
  if (i >= 0 && i + 1 < args.length) return args.map((a, j) => (j === i + 1 ? value : a)); // replace, never add a second --port
  return [...args, flag, value];
};

export interface PortApplication {
  command: StartCommand;
  how: PortStrategy;
}

/** Returns the command rewritten so the service listens on `port`. Only digits ever reach the command line or environment. */
export function applyPort(cmd: StartCommand, port: number): PortApplication {
  const p = String(Math.trunc(port));
  const how = strategyFor(cmd);
  if (how === "none") return { command: cmd, how };
  if (how === "env") {
    const name = cmd.id === "gradio-run" ? "GRADIO_SERVER_PORT" : "PORT";
    return { command: { ...cmd, env: { ...cmd.env, [name]: p } }, how };
  }

  const base = baseName(cmd.command);
  const args = cmd.args;
  const full = [cmd.command, ...args].join(" ").toLowerCase();
  let next: string[];
  if (["npm", "pnpm", "yarn", "bun"].includes(base) && args[0] === "run") {
    // npm needs `--` to forward options to the script; pnpm, yarn and bun forward them directly.
    next = base === "npm" ? (args.includes("--") ? setOption(args, "--port", p) : [...args, "--", "--port", p]) : setOption(args, "--port", p);
  } else if (args.includes("runserver")) {
    const i = args.indexOf("runserver");
    next = /^(\d+|[\w.:\[\]-]+:\d+)$/.test(args[i + 1] ?? "") ? args.map((a, j) => (j === i + 1 ? p : a)) : [...args, p];
  } else if (full.includes("streamlit")) next = setOption(args, "--server.port", p);
  else if (args.includes("spring-boot:run")) next = [...args.filter((a) => !a.startsWith("-Dspring-boot.run.arguments=")), `-Dspring-boot.run.arguments=--server.port=${p}`];
  else if (args.includes("bootRun")) next = [...args.filter((a) => !a.startsWith("--args=")), `--args=--server.port=${p}`];
  else if (full.includes("artisan")) next = [...args.filter((a) => !a.startsWith("--port")), `--port=${p}`];
  else if (full.includes("rails")) next = setOption(args, "-p", p);
  else next = setOption(args, "--port", p); // uvicorn, flask, npx/pnpm exec/yarn/bun x vite|next|ng, ...
  return { command: { ...cmd, args: next }, how };
}
