import { describe, it, expect } from "vitest";
import { buildPythonCompatReport, compareVersions, detectPythonRuntimes, findPythonConstraint, satisfiesSpec, wheelIssues, type Exec } from "../pythonCompat";
import { scanRequirements } from "../pythonDeps";
import { mkProject } from "../../detection/__tests__/helpers";

describe("version specifiers", () => {
  it.each([
    ["3.12.3", ">=3.9", true], ["3.8.10", ">=3.9", false], ["3.13.0", ">=3.9,<3.13", false], ["3.12.9", ">=3.9,<3.13", true],
    ["3.12.0", "==3.12.*", true], ["3.13.1", "==3.12.*", false], ["3.12.2", "!=3.12.*", false], ["3.11.0", "!=3.12.*", true],
    ["3.12.5", "~=3.12.1", true], ["3.13.0", "~=3.12.1", false], ["3.14.0", "~=3.10", true], ["4.0.0", "~=3.10", false],
    ["3.11.4", "^3.10", true], ["4.0.0", "^3.10", false], ["3.9.0", "^3.10", false],
    ["3.10.2", "~3.10", true], ["3.11.0", "~3.10", false],
    ["3.9.0", "^3.8 || ^3.10", true], ["3.7.0", "^3.8 || ^3.10", false],
    ["3.12.0", ">=3.9 <3.13", true], ["3.13.0", ">=3.9 <3.13", false], ["3.12.0", ">= 3.9", true],
    ["3.12.0", "3.12", true], // unknown syntax never claims incompatibility
    ["3.12.0", "", true],
  ])("%s satisfies %j → %s", (v, spec, expected) => expect(satisfiesSpec(v, spec)).toBe(expected));
  it("compares versions numerically (3.9 < 3.10) and ignores trailing zeros", () => {
    expect(compareVersions("3.9", "3.10")).toBe(-1);
    expect(compareVersions("3.12", "3.12.0")).toBe(0);
    expect(compareVersions("1.26.0", "1.9.9")).toBe(1);
  });
});

describe("the Python version a project asks for", () => {
  it.each([
    [{ "pyproject.toml": '[project]\nrequires-python = ">=3.9,<3.13"' }, ">=3.9,<3.13", /requires-python/],
    [{ "pyproject.toml": '[tool.poetry.dependencies]\npython = "^3.11"' }, "^3.11", /poetry/],
    [{ Pipfile: '[requires]\npython_version = "3.12"' }, "==3.12.*", /Pipfile/],
    [{ Pipfile: '[requires]\npython_full_version = "3.12.3"' }, "==3.12.3", /Pipfile/],
    [{ ".python-version": "3.13\n" }, "==3.13.*", /\.python-version/],
    [{ ".python-version": "3.12.4" }, "==3.12.4", /\.python-version/],
    [{ "runtime.txt": "python-3.11.9" }, "==3.11.9", /runtime\.txt/],
  ])("%j", (files, constraint, source) => {
    const f = findPythonConstraint(mkProject(files as Record<string, string>));
    expect(f?.constraint).toBe(constraint);
    expect(f?.source).toMatch(source);
  });
  it("pyproject requires-python wins over .python-version; nothing declared gives null", () => {
    expect(findPythonConstraint(mkProject({ "pyproject.toml": '[project]\nrequires-python=">=3.10"', ".python-version": "3.12" }))?.constraint).toBe(">=3.10");
    expect(findPythonConstraint(mkProject({ "requirements.txt": "flask" }))).toBeNull();
  });
});

describe("packages known to lack wheels (heuristic)", () => {
  const reqs = (text: string) => scanRequirements(mkProject({ "requirements.txt": text }));
  it("pinned versions older than the first wheel for 3.12 / 3.13 are flagged, with a safe recommendation", () => {
    const r = reqs("numpy==1.24.0\npandas==2.0.3\nrequests==2.31.0\n");
    const a = wheelIssues(r, "3.12");
    expect(a.map((i) => i.text.split("==")[0]).sort()).toEqual(["numpy", "pandas"]);
    expect(a[0].fix).toMatch(/will not change your pins automatically/);
    expect(wheelIssues(reqs("numpy==1.26.4\n"), "3.12")).toEqual([]);
    expect(wheelIssues(reqs("numpy==1.26.4\n"), "3.13")).toHaveLength(1); // 3.13 needs numpy >= 2.1
    expect(wheelIssues(reqs("numpy==2.1.0\n"), "3.13")).toEqual([]);
  });
  it("an upper bound below the first supported release is flagged; open ranges and other versions are not", () => {
    expect(wheelIssues(reqs("numpy<1.26\n"), "3.12")).toHaveLength(1);
    expect(wheelIssues(reqs("numpy<=1.25.9\n"), "3.12")).toHaveLength(1);
    expect(wheelIssues(reqs("numpy>=1.20\n"), "3.12")).toEqual([]);
    expect(wheelIssues(reqs("numpy<2\n"), "3.12")).toEqual([]);
    expect(wheelIssues(reqs("numpy==1.20.0\n"), "3.11")).toEqual([]); // only 3.12/3.13 are judged
    expect(wheelIssues(reqs("unknownpkg==0.0.1\n"), "3.13")).toEqual([]);
  });
});

describe("installed interpreters", () => {
  const fake = (map: Record<string, string | null>): Exec => (c, a) => map[`${c} ${a.join(" ")}`.trim()] ?? null;
  it("POSIX: python3 and python3.x commands, first command per minor wins", () => {
    const rt = detectPythonRuntimes(fake({ "python3 --version": "Python 3.13.1", "python3.12 --version": "Python 3.12.7", "python3.13 --version": "Python 3.13.1", python: null as never }), "linux");
    expect(rt).toEqual([{ version: "3.13.1", command: "python3" }, { version: "3.12.7", command: "python3.12" }]);
  });
  it("Windows: uses the py launcher listing", () => {
    const rt = detectPythonRuntimes(fake({
      "python --version": "Python 3.13.0",
      "py -0p": " -V:3.13 *        C:\\Python313\\python.exe\n -V:3.12          C:\\Python312\\python.exe\n",
      "py -3.12 --version": "Python 3.12.6", "py -3.13 --version": "Python 3.13.0",
    }), "win32");
    expect(rt).toEqual([{ version: "3.13.0", command: "python" }, { version: "3.12.6", command: "py -3.12" }]);
  });
  it("nothing installed → empty", () => expect(detectPythonRuntimes(fake({}), "linux")).toEqual([]));
});

describe("the compatibility report", () => {
  const exec: Exec = (c, a) => ({ "python3 --version": "Python 3.13.1", "python3.12 --version": "Python 3.12.7", "python3.13 --version": "Python 3.13.1" } as Record<string, string>)[`${c} ${a.join(" ")}`.trim()] ?? null;
  it("not a Python folder → null", () => expect(buildPythonCompatReport(mkProject({ "package.json": "{}" }), exec, "linux")).toBeNull());

  it("default 3.13 is outside requires-python but 3.12 fits: recommends the exact interpreter and never deletes .venv", () => {
    const d = mkProject({ "pyproject.toml": '[project]\nrequires-python = ">=3.9,<3.13"\ndependencies = ["flask"]', "requirements.txt": "flask\n" });
    const r = buildPythonCompatReport(d, exec, "linux")!;
    expect(r.constraint).toBe(">=3.9,<3.13");
    expect(r.targets).toEqual([
      { version: "3.12", installed: true, satisfiesConstraint: true, packageIssues: [] },
      { version: "3.13", installed: true, satisfiesConstraint: false, packageIssues: [] },
    ]);
    expect(r.runtimes.map((x) => [x.version, x.satisfiesConstraint])).toEqual([["3.13.1", false], ["3.12.7", true]]);
    expect(r.recommendations.join(" ")).toMatch(/python3\.12 -m venv \.venv/);
    expect(r.recommendations.join(" ")).toMatch(/will not delete an existing \.venv/);
  });

  it("an old numpy pin makes both targets problematic and recommends upgrading, not silently changing it", () => {
    const r = buildPythonCompatReport(mkProject({ "requirements.txt": "numpy==1.24.0\n" }), exec, "linux")!;
    expect(r.targets.every((t) => t.packageIssues.length === 1)).toBe(true);
    expect(r.recommendations.some((x) => /Upgrade numpy to >=1\.26\.0/.test(x))).toBe(true);
    expect(r.recommendations.some((x) => /Upgrade numpy to >=2\.1\.0/.test(x))).toBe(true);
    expect(r.heuristicNote).toMatch(/can be out of date/);
  });

  it("no constraint and no known problems: everything is reported neutrally", () => {
    const r = buildPythonCompatReport(mkProject({ "requirements.txt": "requests\n" }), exec, "linux")!;
    expect(r.constraint).toBeNull();
    expect(r.targets.map((t) => t.satisfiesConstraint)).toEqual([null, null]);
    expect(r.recommendations).toEqual([]);
  });

  it("no interpreter at all → says to install 3.12 or 3.13; 3.12/3.13 still get verdicts", () => {
    const r = buildPythonCompatReport(mkProject({ "pyproject.toml": '[project]\nrequires-python = ">=3.12"' }), () => null, "linux")!;
    expect(r.runtimes).toEqual([]);
    expect(r.recommendations[0]).toMatch(/Install Python 3\.12 or 3\.13/);
    expect(r.targets.map((t) => [t.version, t.installed, t.satisfiesConstraint])).toEqual([["3.12", false, true], ["3.13", false, true]]);
  });

  it("the tool in use (uv/poetry/pipenv/pip) is reported", () => {
    expect(buildPythonCompatReport(mkProject({ "uv.lock": "", "pyproject.toml": '[project]\nname="x"' }), exec, "linux")!.tool).toBe("uv");
  });
});
