import { describe, it, expect } from "vitest";
import { isAppNavigation, parseExternalUrl } from "../urlPolicy";
import { confirmTunnel } from "../../extras/tunnelConfirm";
import { fakeDialog } from "./helpers";

describe("external URL policy", () => {
  it.each([
    ["https://github.com/owner/repo", "https://github.com/owner/repo"],
    ["https://example.com:8443/a?b=c#d", "https://example.com:8443/a?b=c#d"],
    ["http://localhost:5173", "http://localhost:5173/"],
    ["http://127.0.0.1:8000/docs", "http://127.0.0.1:8000/docs"],
    ["http://[::1]:3000", "http://[::1]:3000/"],
  ])("opens %s", (raw, expected) => expect(parseExternalUrl(raw)).toEqual({ ok: true, url: expected }));

  it.each([
    "file:///C:/Windows/System32/calc.exe", "javascript:alert(1)", "data:text/html,<script>1</script>", "vbscript:x", "blob:https://x/y",
    "vscode://file/C:/secret", "ms-msdt:/id PCWDiagnostic", "search-ms:query=x", "steam://run/1", "ftp://example.com/x", "chrome://settings", "about:blank",
    "\\\\server\\share\\file", "//evil.com/x",
  ])("never opens the scheme/shape %s", (raw) => expect(parseExternalUrl(raw).ok).toBe(false));

  it.each([
    ["http://example.com", "plain http to a remote host"], ["http://localhost", "localhost without a port"], ["http://localhost:0", "port 0"], ["http://localhost:99999", "port out of range"],
    ["http://localhost.evil.com:8000", "lookalike host"], ["http://127.0.0.1.evil.com:8000", "lookalike IP"], ["http://evil.com:8000@localhost:8000", "credentials in front of localhost"],
    ["http://localhost:8000@evil.com", "host hidden after @"], ["https://user:pass@example.com", "credentials"], ["https://example.com/a b", "space"], ["https://example.com/\u0000", "NUL"],
    ["https://example.com/\n", "newline"], ["https://exa\\mple.com", "backslash"], ["https://", "no host"], ["", "empty"], ["not a url", "garbage"],
    ["https://example.com/" + "a".repeat(3000), "too long"],
  ])("rejects %s (%s)", (raw) => expect(parseExternalUrl(raw).ok).toBe(false));

  it("rejects non-strings", () => {
    for (const v of [undefined, null, 5, {}, ["https://x.com"], true]) expect(parseExternalUrl(v).ok).toBe(false);
  });
  it("gives a reason for every refusal", () => {
    const r = parseExternalUrl("javascript:alert(1)");
    expect(r.ok === false && r.reason).toMatch(/not opened/);
  });
});

describe("navigation inside the app window", () => {
  const dev = { devOrigin: "http://localhost:5173" };
  const prod = { indexFileUrl: "file:///C:/Program%20Files/SG%20Starter/resources/app/dist/renderer/index.html" };
  it("dev: only the dev server origin", () => {
    expect(isAppNavigation("http://localhost:5173/", dev)).toBe(true);
    expect(isAppNavigation("http://localhost:5173/#/x", dev)).toBe(true);
    for (const t of ["http://localhost:5174/", "https://evil.com/", "http://localhost.evil.com:5173/", "http://localhost:5173.evil.com/", "http://localhost:5173@evil.com/", "http://localhost:51730/", "file:///etc/passwd", "javascript:1"]) expect(isAppNavigation(t, dev)).toBe(false);
  });
  it("packaged: only the app's own index.html (a hash change is fine)", () => {
    expect(isAppNavigation(prod.indexFileUrl + "#section", prod)).toBe(true);
    for (const t of ["file:///C:/Program%20Files/SG%20Starter/resources/app/dist/renderer/other.html", "file:///C:/Users/me/evil.html", "https://evil.com/", "http://localhost:5173/"]) expect(isAppNavigation(t, prod)).toBe(false);
  });
  it("with nothing configured, nothing is allowed; garbage never throws", () => {
    expect(isAppNavigation("http://localhost:5173/", {})).toBe(false);
    expect(isAppNavigation("::not a url::", dev)).toBe(false);
  });
});

describe("public sharing needs a native confirmation", () => {
  it("cancel is the default and sharing happens only on the explicit button", async () => {
    const no = fakeDialog(0), yes = fakeDialog(1);
    expect(await confirmTunnel(no.show, { projectName: "app", port: 5173, tool: "cloudflared" })).toBe(false);
    expect(await confirmTunnel(yes.show, { projectName: "app", port: 5173, tool: "cloudflared" })).toBe(true);
    expect(yes.calls[0]).toMatchObject({ defaultId: 0, cancelId: 0, buttons: ["Cancel", "Create public link"] });
  });
  it("says what becomes reachable, and that localtunnel is downloaded from npm and run", async () => {
    const d = fakeDialog(0);
    await confirmTunnel(d.show, { projectName: "app", port: 8000, tool: "localtunnel" });
    expect(d.calls[0].detail).toMatch(/port 8000/);
    expect(d.calls[0].detail).toMatch(/internet/);
    expect(d.calls[0].detail).toMatch(/downloaded from npm and run/);
    const c = fakeDialog(0);
    await confirmTunnel(c.show, { projectName: "app", port: 8000, tool: "cloudflared" });
    expect(c.calls[0].detail).not.toMatch(/downloaded from npm/);
  });
});

import { confirmAddPath } from "../../extras/addConfirm";
describe("a dropped path must be confirmed natively", () => {
  it("nothing is added unless the user presses the explicit button; Cancel is the default", async () => {
    const no = fakeDialog(0), yes = fakeDialog(1);
    expect(await confirmAddPath(no.show, "C:\\Users\\me\\proj", "folder")).toBe(false);
    expect(await confirmAddPath(yes.show, "C:\\x\\app.zip", "zip")).toBe(true);
    expect(no.calls[0]).toMatchObject({ defaultId: 0, cancelId: 0 });
    expect(yes.calls[0].detail).toContain("C:\\x\\app.zip");
    expect(yes.calls[0].detail).toMatch(/extracting it/);
    expect(no.calls[0].detail).toMatch(/Nothing is run until you review/);
  });
});
