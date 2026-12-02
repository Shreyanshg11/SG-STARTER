# SG Starter security model (0.3.0 work in progress)

A project folder is **untrusted input**. Anything inside it (its `.sgstarter/config.json`, `package.json`, scripts,
symlinks, `.env`) may have been written by someone else.

## Approval ("trust")
- Nothing runs until the user approves it in a **native dialog shown by the main process**. The renderer can only
  request the dialog; it cannot approve. Approval is refused if the project changes while the dialog is open.
- Every project needs a one-time review: new, cloned, ZIP-imported, and projects registered by 0.2.0 (no auto-trust).
- Approval is stored in `~/.sgstarter/global-config.json` (outside the project) keyed by the **canonical folder path**
  (symlinks resolved), never by `projectId`. Copying or moving a folder therefore never carries approval along.
- Approval covers two hashes. **Core**: each command (executable, args, cwd, env, stop command, order), the
  `package.json` scripts those commands invoke (incl. `pre`/`post` hooks and npm install lifecycle hooks), files
  referenced by those scripts, and the content of local files the commands execute or build from (`main.py`, `mvnw`,
  `pom.xml`, ...). **Dependency files**: `package.json` dependency fields (dependencies, devDependencies,
  optional/peer, overrides, resolutions, pnpm, workspaces, packageManager), npm/pnpm/yarn/bun lockfiles and package
  manager config (`.npmrc`, `.yarnrc*`, `.pnpmfile.*`, `.yarn/releases`), requirements files with their `-r`/`-c`
  includes, `pyproject.toml`, `setup.py`, `setup.cfg`, `Pipfile(.lock)`, poetry/uv/pdm lockfiles, Dockerfiles, and
  docker-compose build references (heuristic text matching of `build:`, `context:`, `dockerfile:`). They are looked
  up in the project root and in every command working folder. A change to either hash (or a file appearing or being
  deleted) asks for a fresh review, and the dialog says which part changed.
- When SG Starter itself runs an approved install, lockfiles may be created or updated. Only the dependency-file
  hash is re-baselined afterwards, and only if the core hash still matches, so an install can never absorb a change
  to commands, scripts or executed files.
- Not covered: files inside `.venv` / `node_modules` (see below), JVM wrapper/plugin files beyond `pom.xml` /
  `build.gradle*`, compose `env_file:` lists, and `.python-version`-style interpreter pins.

## Existing environments
- A `node_modules`, `.venv` or `venv` in the project root or in any command working folder is listed in the review
  dialog (symlinked ones are flagged) and approval needs an explicit tick-box acknowledgement. Pressing Approve
  without it re-asks; it never approves silently.
- Acknowledged environments are stored with the approval. An environment that appears later (for example from a ZIP
  update, or one you create in your own terminal) puts the project back in "Review: existing environment" and blocks
  start, auto-start and auto-restart until acknowledged. Environments SG Starter creates itself during an approved
  install are recorded automatically and do not prompt. A command change resets the acknowledgements.
- SG Starter cannot verify the contents of an environment, only that you were told about it.

## Dependency install scripts
- Approval has two levels: run the project's commands, and additionally allow **install scripts**.
- Without the second approval, installs run restricted: `--ignore-scripts` (npm/pnpm/yarn/bun) and
  `--only-binary=:all:` (pip). Steps that build the project's own package (`pip install -e .`) are blocked until
  install scripts are allowed. Restricted mode can make some projects fail to install; the log says why.
- Even with approval, a package can run code at install time. Approve only projects you trust.

## Files and paths
- IPC project paths must resolve to a registered project folder (`assertRegisteredProject`).
- Command working folders must resolve (symlinks followed) inside the project, else the start is refused.
- SG Starter never reads or writes through symlinks planted inside a project: `.env`, `.sgstarter/config.json`,
  `.sgstarter/logs`, env sub-folders. ZIP export skips symlinks and `.env` secrets.
- `projectId` from a config file is validated (UUID) and re-issued when it collides with another registered folder.

## Not covered / known limits
- A project that already contains its own `.venv` or `node_modules` before the first approval: the dialog warns, but
  SG Starter cannot verify those binaries.
- A compromised renderer can request dialogs (not approve them) and can still call other registered-project IPC.
- Windows `cmd.exe` quoting refuses arguments containing `"`, `%` or line breaks instead of attempting to escape them.
- Windows behaviour (quoting, junctions, process trees) is tested with mocked platforms only; Electron UI flows
  (the dialog buttons, project card badge) have no automated UI test. The approval logic is tested with an
  injected dialog function.

## Detection and installation (Phase 4)
- Detection reads files but never runs anything and never writes outside `.sgstarter`. Files reached through
  symlinks are not read. A freshly detected project is **not** trusted: every tier needs the review dialog first.
- Generated commands come from fixed templates. File contents (script bodies, dependency strings in `pyproject.toml`,
  folder names, `EXPOSE` values) are never interpolated into command lines; the review dialog shows script bodies instead.
- Package managers are chosen from the project's own signals (`packageManager`, lockfiles, config files). SG Starter
  never installs a package manager; a missing one is reported with instructions.
- Install-script policy covers: npm/pnpm/yarn/bun (`--ignore-scripts`), pip (`--only-binary=:all:`; `-e .` blocked),
  uv (`--no-build`), composer (`--no-scripts --no-plugins`). Poetry, Pipenv, Bundler and `dotnet restore` have no safe
  restriction, so they are blocked until install scripts are approved. `uv run --no-sync` never installs implicitly.
- Install output is redacted (URL passwords, auth tokens, key=value secrets) before it is logged or shown, including
  the command line itself. Runtime logs of started projects are not redacted yet (planned for the logging phase).
- Automatic retries: only transient network failures, at most twice, with the identical command. Nothing else is
  retried, and recovery advice is text only: SG Starter never deletes `.venv`/`node_modules`, edits pins, or approves
  scripts for you.
- The dependency fingerprint also covers composer, Bundler, Go, Cargo, .NET (`*.csproj`, `NuGet.config`, ...), Maven and
  Gradle files; `vendor/` counts as an existing environment.

## Ports, services and processes (Phase 5)
- **Trust is unchanged.** Starting a single service, restarting a service and restarting a project all go through the
  same gate as a full start: an unapproved or changed project cannot be started this way. Per-service IPC also requires
  that the project is registered, that the id belongs to that folder, and that the service is one of the project's own.
- **Ports.** All services are allocated together: a configured port is kept when free, otherwise the next free port is
  used and the reason names the program in the way. Two services of a project never share a port, and ports of services
  that are already running are reserved. Nothing is ever killed to free a port. Each framework is handed its port the way
  it understands (a `--port` option, or `PORT` in the environment for NestJS and Express); only digits reach the command line.
- **Env sync is injection, not editing.** Frontend API URLs follow the backend's real port through the frontend process's
  environment at launch (this takes precedence over `.env` files in Vite, Next.js and Create React App). Only variables
  the project already declares, with a public prefix (`VITE_`, `REACT_APP_`, `NEXT_PUBLIC_`, `NUXT_PUBLIC_`, `PUBLIC_`,
  `VUE_APP_`) and a localhost URL, are ever touched, so `NODE_OPTIONS`, `PATH` and similar can never be set. Anything
  else becomes a warning. Persisting a value to `<service>/.env.local` is optional, shows the exact before/after line in a
  native dialog (default button: Cancel), backs the old file up outside the project, refuses symlinks, and is refused if
  the file changes while the dialog is open. The renderer chooses an item; main recomputes what is written.
- **Health** distinguishes started, listening, responding, healthy and unhealthy. A live process or an open port is never
  "healthy"; that needs an HTTP success (2xx/3xx, or 401/403) on a fixed path. Probes go to the loopback interface only,
  on ports SG Starter assigned, with GET, no redirects and no body read.
- **Leftover processes.** Every launched PID is recorded in `~/.sgstarter/running.json`. After a crash, an entry is shown
  as an orphan only if its PID is alive AND the OS start time matches the recorded launch time, so a recycled PID is never
  reported or stopped. "Stop them" can only stop entries from that file. A second SG Starter window is refused (single
  instance lock) because two copies would fight over ports and processes.
- **Not covered:** a real "defunct" (zombie) entry in the OS process table cannot be killed from outside its parent;
  SG Starter detects and stops live leftovers instead. CPU usage is not available on Windows (shown as n/a, not 0).

## Window, links and screens (Phase 6)
- **Window:** `contextIsolation`, `sandbox` and `webSecurity` are on; Node integration, `<webview>`, new windows and
  foreign navigation are blocked; every permission request (camera, notifications, geolocation, ...) is denied. The
  Content Security Policy allows only the app's own scripts and closes `object`, `base`, `form`, `frame` and `connect`
  to anything else. A source-level test fails the build if any of this is weakened.
- **Links:** SG Starter only hands https URLs, or `http://localhost:<port>`, to the system browser. `file:`,
  `javascript:`, `data:`, app-protocol links (`vscode:`, `ms-msdt:`, ...), embedded credentials, backslashes,
  whitespace and look-alike hosts (`localhost.evil.com`, `localhost:80@evil.com`) are refused. Service URLs are built
  from SG Starter's own port record, never from a port the page names.
- **Native confirmations (default button: Cancel):** adding a dropped folder or ZIP, sharing a port publicly (the dialog
  says when localtunnel would be downloaded from npm and run), persisting a sync to `.env.local`, and project approval.
  The page can only ask; it cannot approve. Sharing is limited to a running service of a registered project.
- **IPC audit:** a source-scanning test requires every channel that takes a project path or id to validate it, or to be
  on a short list with its reason (read-only, registry-only, or stops processes SG Starter started). It found and fixed
  an unguarded log-read channel and an "open any localhost port" channel.
- **Secrets:** runtime output of started programs is redacted before it is shown or saved (install output already was).
  The `.env` editor shows a masked preview; values are revealed only when you choose Edit. Redaction works per output
  chunk, so a secret split across two chunks can slip through, and it only recognises common patterns (URL passwords,
  well-known token formats, `NAME=value` where the name looks secret).
- **Screens:** the setup wizard, running-processes, port and about views are read-only; they start, stop and write
  nothing themselves. Everything they display that came from a project (names, reasons, commands, errors) is rendered
  as plain text, and a test forbids HTML injection APIs in the renderer.
