import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";

const root = path.resolve(__dirname, "../../..");
const read = (f: string) => fs.readFileSync(path.join(root, f), "utf-8");
const REPO = "https://github.com/Shreyanshg11/SG-STARTER";

describe("public repository files", () => {
  it("LICENSE is MIT, 2026, Shreyansh Gupta", () => {
    const l = read("LICENSE");
    expect(l.startsWith("MIT License")).toBe(true);
    expect(l).toContain("Copyright (c) 2026 Shreyansh Gupta");
  });

  it("package.json: MIT, still private, correct repository, homepage and bugs URLs", () => {
    const p = JSON.parse(read("package.json"));
    expect(p).toMatchObject({ license: "MIT", private: true, repository: { type: "git", url: `git+${REPO}.git` }, homepage: "https://shreyanshg11.github.io/SG-STARTER/", bugs: { url: `${REPO}/issues` } });
    expect(JSON.parse(read("package-lock.json")).packages[""].license).toBe("MIT");
  });

  it("SECURITY.md explains private reporting and links to the design document", () => {
    const s = read("SECURITY.md");
    expect(s).toContain(`${REPO}/security/advisories/new`);
    expect(s).toMatch(/privately/i);
    expect(fs.existsSync(path.join(root, "docs/SECURITY.md"))).toBe(true);
  });

  it("Pages workflow: main only (no pull_request), minimal permissions, deploys the site folder", () => {
    const y = read(".github/workflows/pages.yml");
    expect(y).toMatch(/branches: \[main\]/);
    expect(y).not.toContain("pull_request");
    expect(y).toMatch(/permissions:\n  contents: read\n  pages: write\n  id-token: write/);
    expect(y).toContain("actions/upload-pages-artifact@v3");
    expect(y).toContain("actions/deploy-pages@v4");
    expect(y).toMatch(/path: site/);
    expect(y).toContain("name: github-pages");
  });

  it("the CI workflow keeps read-only permissions", () => {
    expect(read(".github/workflows/ci.yml")).toMatch(/^permissions:\n  contents: read\n/m);
  });

  it("site/index.html: downloads disabled with empty URLs, no remote resources, internal anchors resolve, only repository links go out", () => {
    const h = read("site/index.html");
    for (const id of ["dl-installer", "dl-portable"]) expect(h).toMatch(new RegExp(`<a [^>]*id="${id}"[^>]*aria-disabled="true"`));
    expect(h).toContain('var INSTALLER_URL = "";');
    expect(h).toContain('var PORTABLE_URL = "";');
    expect(h).not.toMatch(/(src|srcset)="https?:/);
    expect(h).not.toMatch(/<link [^>]*href="https?:/);
    for (const m of h.matchAll(/href="(https?:[^"]+)"/g)) expect(m[1].startsWith(REPO)).toBe(true);
    for (const m of h.matchAll(/href="#([^"]+)"/g)) expect(h, m[1]).toMatch(new RegExp(`id="${m[1]}"`));
    const positive = h.replace(/\b(not|never)( yet| been)*( been)? (tested|verified)/gi, ""); // negations ("not tested on Windows") are the honest wording
    expect(positive).not.toMatch(/(tested|verified) on windows|production.ready|ready for release/i);
  });

  it("README references the license, and every relative link in the markdown docs resolves", () => {
    expect(read("README.md")).toContain("[LICENSE](LICENSE)");
    const files = ["README.md", "SECURITY.md", "RELEASE_NOTES.md", "CHANGELOG.md", ...fs.readdirSync(path.join(root, "docs")).filter((f) => f.endsWith(".md")).map((f) => `docs/${f}`)];
    const broken: string[] = [];
    for (const f of files) for (const m of read(f).matchAll(/\]\(([^)#\s]+)(#[^)]*)?\)/g)) if (!/^(https?:|mailto:)/.test(m[1]) && !fs.existsSync(path.normalize(path.join(root, path.dirname(f), m[1])))) broken.push(`${f} -> ${m[1]}`);
    expect(broken).toEqual([]);
  });
});

describe("release workflow, changelog and README accuracy", () => {
  it("CI runs on v* tag pushes, and the installer job (needs verify) is gated on those tags", () => {
    const y = read(".github/workflows/ci.yml");
    expect(y).toMatch(/push:\n    branches: \[main\]\n    tags: \["v\*"\]/);
    expect(y).toMatch(/installer:\n    needs: verify\n    if: github\.event_name == 'workflow_dispatch' \|\| startsWith\(github\.ref, 'refs\/tags\/v'\)/);
  });

  it("CHANGELOG mentions systeminformation only to say it was removed", () => {
    const lines = read("CHANGELOG.md").split("\n").filter((l) => l.includes("systeminformation"));
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) expect(l).toMatch(/removed/);
  });

  it("README states that Windows upgrade and data preservation are unverified", () => {
    const r = read("README.md");
    expect(r).toMatch(/Upgrading an existing SG Starter installation has \*\*not been verified on Windows\*\*/);
    expect(r).not.toMatch(/keeps your data/i);
  });
});
