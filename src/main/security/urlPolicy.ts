export type UrlCheck = { ok: true; url: string } | { ok: false; reason: string };

const MAX_URL_LENGTH = 2048;
const isLoopback = (host: string) => host === "localhost" || host === "127.0.0.1" || host === "::1";

/**
 * The only URLs SG Starter will hand to the operating system's browser: https anywhere, or plain http to
 * localhost with an explicit port (the dev servers it started). No credentials, no whitespace or backslashes,
 * and never file:, javascript:, data:, or app-protocol links (vscode:, ms-msdt:, ...) that could run something.
 */
export function parseExternalUrl(raw: unknown): UrlCheck {
  if (typeof raw !== "string" || raw.length === 0) return { ok: false, reason: "Not a URL." };
  if (raw.length > MAX_URL_LENGTH) return { ok: false, reason: "URL is too long." };
  if (/[\u0000-\u0020\u007f-\u009f\\]/.test(raw)) return { ok: false, reason: "URL contains whitespace, control characters or backslashes." };
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { ok: false, reason: "Not a valid URL." };
  }
  if (u.username || u.password) return { ok: false, reason: "URLs with embedded credentials are not opened." };
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (u.protocol === "https:") return host ? { ok: true, url: u.href } : { ok: false, reason: "URL has no host." };
  if (u.protocol === "http:") {
    const port = Number(u.port);
    return isLoopback(host) && Number.isInteger(port) && port >= 1 && port <= 65535
      ? { ok: true, url: u.href }
      : { ok: false, reason: "Plain http is only opened for localhost with a port." };
  }
  return { ok: false, reason: `The ${u.protocol} scheme is not opened.` };
}

/** Is `target` the app's own page? (dev server origin, or the packaged index.html itself) */
export function isAppNavigation(target: string, app: { devOrigin?: string; indexFileUrl?: string }): boolean {
  let u: URL;
  try {
    u = new URL(target);
  } catch {
    return false;
  }
  if (app.devOrigin && u.origin === app.devOrigin) return true;
  if (app.indexFileUrl) {
    try {
      return u.protocol === "file:" && u.pathname === new URL(app.indexFileUrl).pathname;
    } catch {
      return false;
    }
  }
  return false;
}
