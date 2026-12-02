import * as path from "node:path";

/** What to do when a tool is missing. SG Starter never installs tools itself. */
export const TOOL_HINTS: Record<string, string> = {
  node: "Install Node.js from https://nodejs.org (it includes npm).",
  npm: "Install Node.js from https://nodejs.org (it includes npm).",
  pnpm: "Run `corepack enable` (Node 16.13+), or `npm install -g pnpm`.",
  yarn: "Run `corepack enable` (Node 16.13+), or `npm install -g yarn`.",
  bun: "Install Bun from https://bun.sh.",
  python: "Install Python 3.12 or 3.13 from https://www.python.org/downloads/ (on Windows tick \"Add python.exe to PATH\").",
  pip: "Run `python -m ensurepip --upgrade`, or reinstall Python with pip included.",
  uv: "Install uv: https://docs.astral.sh/uv/getting-started/installation/",
  poetry: "Install Poetry: https://python-poetry.org/docs/#installation",
  pipenv: "Run `python -m pip install --user pipenv`.",
  java: "Install a JDK (17 or newer), for example from https://adoptium.net, and make sure `java` is on PATH.",
  mvn: "Install Maven (https://maven.apache.org) or use the project's mvnw wrapper.",
  gradle: "Install Gradle (https://gradle.org) or use the project's gradlew wrapper.",
  docker: "Install Docker Desktop and make sure it is running.",
  go: "Install Go from https://go.dev/dl/.",
  cargo: "Install Rust with rustup: https://rustup.rs.",
  dotnet: "Install the .NET SDK from https://dotnet.microsoft.com/download.",
  composer: "Install Composer from https://getcomposer.org.",
  php: "Install PHP (https://www.php.net/downloads) and make sure `php` is on PATH.",
  bundle: "Install Ruby, then run `gem install bundler`.",
  ruby: "Install Ruby from https://www.ruby-lang.org.",
};

/** "C:\\x\\npm.cmd" -> "npm", "./mvnw" -> "mvnw". */
export const baseCommand = (command: string): string => path.win32.basename(command.replace(/\//g, "\\")).toLowerCase().replace(/\.(cmd|bat|exe)$/, "");

/** Which tool a command needs, or null for project-local binaries (.venv, node_modules). */
export function toolForCommand(command: string): string | null {
  if (/(^|[\\/])\.?venv[\\/]/.test(command)) return "python";
  const b = baseCommand(command);
  const alias: Record<string, string> = { npx: "npm", python3: "python", py: "python", pip3: "pip", mvnw: "java", gradlew: "java", gradlew_: "java" };
  const tool = alias[b] ?? b;
  return tool in TOOL_HINTS ? tool : null;
}
