import { describe, it, expect } from "vitest";
import AdmZip from "adm-zip";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parseNetstat } from "../portInspector";
import { parseEnvKeys, readEnv, listEnvTargets } from "../envFile";
import { extractTunnelUrl } from "../tunnelManager";
import { normalizeGitUrl, repoNameFromUrl } from "../gitClone";
import { exportProjectZip } from "../exportZip";
import { formatCommands, parseCommands, splitArgs } from "../commandText";
import { runDetection } from "../../detection/engine";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "sgx-"));

describe("extras", () => {
  it("parses netstat listening pid", () => {
    const out = "  TCP    0.0.0.0:3000    0.0.0.0:0    LISTENING    1234\n  TCP    [::]:5173   [::]:0   LISTENING   99";
    expect(parseNetstat(out, 3000)).toBe(1234);
    expect(parseNetstat(out, 5173)).toBe(99);
    expect(parseNetstat(out, 80)).toBeNull();
  });
  it("env keys, missing keys and targets", () => {
    expect(parseEnvKeys("A=1\n# c\nexport B = 2\n 3X=1")).toEqual(["A", "B"]);
    const d = tmp();
    fs.mkdirSync(path.join(d, "backend"));
    fs.writeFileSync(path.join(d, "backend", ".env.example"), "A=\nB=\nC=\n");
    fs.writeFileSync(path.join(d, "backend", ".env"), "A=1\n");
    expect(listEnvTargets(d)).toEqual(["backend"]);
    expect(readEnv(d, "backend").missingKeys).toEqual(["B", "C"]);
    expect(() => readEnv(d, "..")).toThrow();
  });
  it("tunnel url + git url helpers", () => {
    expect(extractTunnelUrl("INF |  https://foo-bar.trycloudflare.com  |")).toBe("https://foo-bar.trycloudflare.com");
    expect(normalizeGitUrl("a/b")).toBe("https://github.com/a/b");
    expect(normalizeGitUrl("--upload-pack=x")).toBeNull();
    expect(repoNameFromUrl("https://github.com/a/my-repo.git")).toBe("my-repo");
    expect(repoNameFromUrl("git@github.com:a/b.git")).toBe("b");
  });
  it("export zip skips node_modules and secrets", () => {
    const d = tmp();
    fs.mkdirSync(path.join(d, "node_modules"));
    fs.writeFileSync(path.join(d, "node_modules", "x.js"), "x");
    fs.writeFileSync(path.join(d, "a.txt"), "a");
    fs.writeFileSync(path.join(d, ".env"), "SECRET=1");
    fs.writeFileSync(path.join(d, ".env.example"), "SECRET=");
    const out = path.join(tmp(), "o.zip");
    exportProjectZip(d, out);
    const names = new AdmZip(out).getEntries().map((e) => e.entryName).sort();
    expect(names).toEqual([".env.example", "a.txt"]);
  });
  it("command text round-trips and keeps ids", () => {
    const existing = [{ id: "npm-install", label: "x", command: "npm", args: ["install"] }];
    expect(splitArgs('a "b c" d')).toEqual(["a", "b c", "d"]);
    const parsed = parseCommands('npm install\nbackend :: python "my app.py"', existing, "custom");
    expect(parsed[0].id).toBe("npm-install");
    expect(parsed[1]).toMatchObject({ command: "python", args: ["my app.py"], cwd: "backend" });
    expect(formatCommands(parsed)).toBe('npm install\nbackend :: python "my app.py"');
  });
  it("detects new frameworks", () => {
    const mk = (files: Record<string, string>) => {
      const d = tmp();
      for (const [k, v] of Object.entries(files)) fs.writeFileSync(path.join(d, k), v);
      return runDetection(d).result?.frameworkId;
    };
    expect(mk({ "requirements.txt": "Django==5\n", "manage.py": "" })).toBe("django");
    expect(mk({ "requirements.txt": "flask\nflask-cors\n", "app.py": "" })).toBe("flask");
    expect(mk({ "requirements.txt": "streamlit\n", "app.py": "" })).toBe("streamlit");
    expect(mk({ "pom.xml": "<artifactId>spring-boot-starter</artifactId>" })).toBe("spring-boot");
    expect(mk({ "docker-compose.yml": "services: {}" })).toBe("docker-compose");
    expect(mk({ "package.json": '{"scripts":{"start":"node x.js"}}' })).toBe("node-script");
    expect(mk({ "main.py": "print(1)" })).toBe("python-script");
  });
});
