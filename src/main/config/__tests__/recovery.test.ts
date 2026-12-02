import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { readJsonFile, writeJsonFile } from "../jsonFile";
import { stripAnsi } from "../../../shared/ansi";
import { appendLog, MAX_LOG_BYTES, readLog } from "../../logs/logService";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "sg-rec-"));

describe("corrupted config is never silently replaced", () => {
  it("a missing file gives the fallback and creates no backup", () => {
    const d = tmp();
    expect(readJsonFile(path.join(d, "c.json"), { projects: [] })).toEqual({ projects: [] });
    expect(fs.readdirSync(d)).toEqual([]);
  });

  it("an unparseable file gives the fallback, keeps the original bytes in ONE backup, even after repeated reads and a write", () => {
    const d = tmp(); const f = path.join(d, "c.json");
    const broken = '{"projects":[{"projectId":"keep-me"';
    fs.writeFileSync(f, broken);
    for (let i = 0; i < 3; i++) expect(readJsonFile(f, { projects: [] })).toEqual({ projects: [] });
    writeJsonFile(f, { projects: [] }); // what the next "add project" would do
    const backups = fs.readdirSync(d).filter((n) => n.includes(".corrupt-"));
    expect(backups).toHaveLength(1);
    expect(fs.readFileSync(path.join(d, backups[0]), "utf-8")).toBe(broken);
  });

  it("valid JSON of the wrong shape is treated the same way", () => {
    const d = tmp(); const f = path.join(d, "c.json");
    fs.writeFileSync(f, "[1,2]");
    expect(readJsonFile(f, { projects: [] }, (v) => !!v && Array.isArray((v as { projects?: unknown }).projects))).toEqual({ projects: [] });
    expect(fs.readdirSync(d).some((n) => n.includes(".corrupt-"))).toBe(true);
  });

  it("a valid file is untouched and writes are atomic (no temp files left, valid JSON)", () => {
    const d = tmp(); const f = path.join(d, "c.json");
    writeJsonFile(f, { projects: [{ a: 1 }] });
    writeJsonFile(f, { projects: [{ a: 2 }] });
    expect(JSON.parse(fs.readFileSync(f, "utf-8"))).toEqual({ projects: [{ a: 2 }] });
    expect(fs.readdirSync(d)).toEqual(["c.json"]);
  });
});

describe("terminal logs", () => {
  it("strips colors, cursor codes and OSC sequences but keeps the text", () => {
    expect(stripAnsi("\u001b[32m✓ ready\u001b[0m in \u001b[1m300ms\u001b[22m")).toBe("✓ ready in 300ms");
    expect(stripAnsi("\u001b[2K\u001b[1G  VITE v5  \u001b[36mhttp://localhost:5173/\u001b[39m")).toBe("  VITE v5  http://localhost:5173/");
    expect(stripAnsi("\u001b]0;title\u0007text")).toBe("text");
    expect(stripAnsi("plain [not an escape] 100%")).toBe("plain [not an escape] 100%");
  });

  it("persisted logs contain no escape codes", () => {
    const d = tmp();
    appendLog(d, { projectId: "p", commandId: "web", stream: "stdout", chunk: "\u001b[31mfailed\u001b[0m\n", timestamp: "2026-01-01T00:00:00Z" });
    expect(readLog(d, "web")).toEqual(["2026-01-01T00:00:00Z failed"]);
  });

  it("a log file is capped: at the limit it rotates to .log.1 and the newest lines stay readable", () => {
    const d = tmp();
    const big = "x".repeat(MAX_LOG_BYTES - 10);
    const ev = (chunk: string) => ({ projectId: "p", commandId: "web", stream: "stdout" as const, chunk, timestamp: "t" });
    appendLog(d, ev(big));
    appendLog(d, ev("newest line"));
    const dir = path.join(d, ".sgstarter", "logs");
    expect(fs.existsSync(path.join(dir, "web.log.1"))).toBe(true);
    expect(readLog(d, "web")).toEqual(["t newest line"]);
    expect(fs.statSync(path.join(dir, "web.log")).size).toBeLessThan(MAX_LOG_BYTES);
  });
});
