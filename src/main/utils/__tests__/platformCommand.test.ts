import { describe, it, expect, afterEach } from "vitest";
import { resolveCommand, prepareSpawn, quoteWinArg } from "../platformCommand";

const originalPlatform = process.platform;

afterEach(() => {
  Object.defineProperty(process, "platform", { value: originalPlatform });
});

describe("resolveCommand", () => {
  it("maps npm to npm.cmd on Windows", () => {
    Object.defineProperty(process, "platform", { value: "win32" });
    expect(resolveCommand("npm")).toBe("npm.cmd");
  });

  it("maps editor CLIs (code, cursor) to their .cmd form on Windows", () => {
    Object.defineProperty(process, "platform", { value: "win32" });
    expect(resolveCommand("code")).toBe("code.cmd");
    expect(resolveCommand("cursor")).toBe("cursor.cmd");
  });

  it("leaves real .exe-based tools unchanged on Windows", () => {
    Object.defineProperty(process, "platform", { value: "win32" });
    expect(resolveCommand("git")).toBe("git");
    expect(resolveCommand("python3")).toBe("python3");
  });

  it("leaves every command unchanged on non-Windows platforms", () => {
    Object.defineProperty(process, "platform", { value: "linux" });
    expect(resolveCommand("npm")).toBe("npm");
  });
});

describe("prepareSpawn (Windows command lines are built and quoted by us)", () => {
  it("leaves POSIX untouched: direct exec, no shell", () => {
    expect(prepareSpawn("npm", ["run", "dev"], "linux")).toEqual({ file: "npm", args: ["run", "dev"], shell: false });
  });
  it("maps npm to npm.cmd and builds one command line on Windows", () => {
    expect(prepareSpawn("npm", ["run", "dev"], "win32")).toEqual({ file: "npm.cmd run dev", args: [], shell: true });
  });
  it("quotes spaces and parentheses in paths (e.g. 'C:\\My Projects (old)\\app')", () => {
    expect(prepareSpawn("code", ["C:\\My Projects (old)\\app"], "win32").file).toBe('code.cmd "C:\\My Projects (old)\\app"');
  });
  it("quotes cmd metacharacters so they stay literal", () => {
    expect(quoteWinArg("a&b")).toBe('"a&b"');
    expect(quoteWinArg("a^b|c")).toBe('"a^b|c"');
    expect(quoteWinArg("")).toBe('""');
  });
  it("doubles trailing backslashes inside quotes", () => {
    expect(quoteWinArg("C:\\my dir\\")).toBe('"C:\\my dir\\\\"');
  });
  it("refuses characters cmd.exe would still interpret: quote, percent, newline", () => {
    expect(() => quoteWinArg('say "hi"')).toThrow(/unsupported character/);
    expect(() => quoteWinArg("%PATH%")).toThrow();
    expect(() => quoteWinArg("a\nb")).toThrow();
    expect(() => prepareSpawn("python", ["-c", "print(1) & calc %x%"], "win32")).toThrow();
  });
  it("handles a Windows venv python path", () => {
    expect(prepareSpawn(".venv\\Scripts\\python", ["manage.py", "runserver"], "win32").file).toBe(".venv\\Scripts\\python manage.py runserver");
  });
});

describe("Windows: explicit executables run without cmd.exe (Windows regression)", () => {
  const node = "C:\\Program Files\\nodejs\\node.exe";
  const script = 'require("fs").writeFileSync("C:\\\\tmp\\\\a b.pid", "100%"); console.log("x & y | z")';

  it("a real .exe receives arguments with quotes, % and & untouched, with no shell", () => {
    expect(prepareSpawn(node, ["-e", script], "win32")).toEqual({ file: node, args: ["-e", script], shell: false });
  });
  it("matches .EXE / .com case-insensitively, also for relative venv executables", () => {
    expect(prepareSpawn("NODE.EXE", ["-v"], "win32").shell).toBe(false);
    expect(prepareSpawn(".venv\\Scripts\\python.exe", ["-m", "pip", "--version"], "win32").shell).toBe(false);
  });
  it("a NUL byte is still refused", () => {
    expect(() => prepareSpawn(node, ["a\0b"], "win32")).toThrow(/NUL/);
  });
  it("security is unchanged for everything that needs cmd.exe: .cmd/.bat shims and bare names stay quoted or refused", () => {
    expect(prepareSpawn("C:\\tools\\yarn.cmd", ["install"], "win32").shell).toBe(true);
    expect(prepareSpawn("build.bat", ["x"], "win32").shell).toBe(true);
    expect(() => prepareSpawn("C:\\tools\\yarn.cmd", ["a&b%PATH%"], "win32")).toThrow(/unsupported character/);
    expect(() => prepareSpawn("node", ["-e", 'console.log("hi")'], "win32")).toThrow(/unsupported character/);
    expect(() => prepareSpawn("python", ["-c", "print(1) & calc %x%"], "win32")).toThrow();
    expect(prepareSpawn("npm", ["run", "dev"], "win32")).toEqual({ file: "npm.cmd run dev", args: [], shell: true });
  });
  it("an executable merely containing '.exe' in the middle is not treated as native", () => {
    expect(prepareSpawn("tool.exe.cmd", ["x"], "win32").shell).toBe(true);
    expect(prepareSpawn("my.exe-wrapper", ["x"], "win32").shell).toBe(true);
  });
  it("POSIX behaviour is unchanged", () => {
    expect(prepareSpawn("/usr/bin/node", ["-e", 'a"b%'], "linux")).toEqual({ file: "/usr/bin/node", args: ["-e", 'a"b%'], shell: false });
  });
});
