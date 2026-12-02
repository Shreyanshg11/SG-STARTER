import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { checkPythonDeps, parseRequirements, venvPython, listInstalledPackages } from "../pythonDeps";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "sgdeps-"));
const fakeVenv = (cwd: string) => {
  const py = venvPython(path.join(cwd, ".venv"));
  fs.mkdirSync(path.dirname(py), { recursive: true });
  fs.writeFileSync(py, "");
};

describe("parseRequirements", () => {
  it("handles comments, extras, pins, includes, options, URLs and markers", () => {
    const d = tmp();
    fs.writeFileSync(path.join(d, "base.txt"), "Pydantic_Core==2.1.0\n");
    fs.writeFileSync(
      path.join(d, "requirements.txt"),
      ["# comment", "-r base.txt", "FastAPI[all]==0.110.0  # inline", "uvicorn>=0.20", "numpy==1.*", "-e .", "--index-url x", "git+https://x/y.git", "pywin32; sys_platform=='win32'", "pkg @ https://x/p.whl", ""].join("\n")
    );
    expect(parseRequirements(d)).toEqual([
      { name: "pydantic-core", pinned: "2.1.0" },
      { name: "fastapi", pinned: "0.110.0" },
      { name: "uvicorn", pinned: null },
      { name: "numpy", pinned: null },
    ]);
  });
  it("does not follow -r includes outside the project", () => {
    const d = tmp();
    fs.writeFileSync(path.join(d, "requirements.txt"), "-r ../evil.txt\nflask\n");
    expect(parseRequirements(d).map((r) => r.name)).toEqual(["flask"]);
  });
});

describe("checkPythonDeps (interpreter output is injected)", () => {
  const reqs = "fastapi==0.110.0\nuvicorn\n";
  it("no .venv folder, or an empty one with no interpreter → no-venv", () => {
    const d = tmp();
    fs.writeFileSync(path.join(d, "requirements.txt"), reqs);
    expect(checkPythonDeps(d).state).toBe("no-venv");
    fs.mkdirSync(path.join(d, ".venv"));
    expect(checkPythonDeps(d, "requirements.txt", () => ({ fastapi: "0.110.0", uvicorn: "1" })).state).toBe("no-venv");
  });
  it("broken interpreter (cannot list packages) → no-venv", () => {
    const d = tmp();
    fs.writeFileSync(path.join(d, "requirements.txt"), reqs);
    fakeVenv(d);
    expect(checkPythonDeps(d, "requirements.txt", () => null).state).toBe("no-venv");
  });
  it("only pip installed → missing, listing what is missing", () => {
    const d = tmp();
    fs.writeFileSync(path.join(d, "requirements.txt"), reqs);
    fakeVenv(d);
    const r = checkPythonDeps(d, "requirements.txt", () => ({ pip: "24.0" }));
    expect(r).toMatchObject({ state: "missing", missing: ["fastapi", "uvicorn"] });
  });
  it("partially installed → missing the rest", () => {
    const d = tmp();
    fs.writeFileSync(path.join(d, "requirements.txt"), reqs);
    fakeVenv(d);
    expect(checkPythonDeps(d, "requirements.txt", () => ({ pip: "24", fastapi: "0.110.0" })).missing).toEqual(["uvicorn"]);
  });
  it("wrong pinned version → mismatch (pin is never silently changed)", () => {
    const d = tmp();
    fs.writeFileSync(path.join(d, "requirements.txt"), reqs);
    fakeVenv(d);
    const r = checkPythonDeps(d, "requirements.txt", () => ({ fastapi: "0.100.0", uvicorn: "1" }));
    expect(r.state).toBe("mismatch");
    expect(r.mismatched[0]).toContain("required 0.110.0");
  });
  it("all present → ok; '1.0' equals '1.0.0'", () => {
    const d = tmp();
    fs.writeFileSync(path.join(d, "requirements.txt"), "a==1.0\n");
    fakeVenv(d);
    expect(checkPythonDeps(d, "requirements.txt", () => ({ a: "1.0.0" })).state).toBe("ok");
  });
  it("no requirements file: baseline-only venv is missing, anything extra is unverifiable", () => {
    const d = tmp();
    fakeVenv(d);
    expect(checkPythonDeps(d, "requirements.txt", () => ({ pip: "24", setuptools: "1" })).state).toBe("missing");
    expect(checkPythonDeps(d, "requirements.txt", () => ({ pip: "24", flask: "3" })).state).toBe("unverifiable");
  });
  it("venvPython uses the Windows layout for win32", () => {
    expect(venvPython("C:\\p (1)\\.venv", "win32")).toBe("C:\\p (1)\\.venv\\Scripts\\python.exe");
    expect(venvPython("/p/.venv", "linux")).toBe("/p/.venv/bin/python");
  });
});

const hasPython = spawnSync("python3", ["--version"]).status === 0;
describe.skipIf(!hasPython)("real venv (uses the machine's python3, offline)", () => {
  it("a freshly created venv reports its real packages and the app's deps as missing", () => {
    const d = tmp();
    fs.writeFileSync(path.join(d, "requirements.txt"), "definitely-not-installed-pkg==1.0\n");
    expect(spawnSync("python3", ["-m", "venv", ".venv"], { cwd: d }).status).toBe(0);
    const installed = listInstalledPackages(path.join(d, ".venv"));
    expect(installed).not.toBeNull();
    expect(Object.keys(installed!)).toContain("pip");
    expect(checkPythonDeps(d)).toMatchObject({ state: "missing", missing: ["definitely-not-installed-pkg"] });
  });
});
