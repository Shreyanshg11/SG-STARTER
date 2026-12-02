const SECRET_KEY = /(PASSWORD|PASSWD|SECRET|TOKEN|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY|CREDENTIAL|AUTH|DATABASE_URL|DB_URL|DSN|CONNECTION_?STRING|COOKIE|SESSION|SIGNING|SALT|CERT|PASS$)/i;
const MASK = "••••••••";

export const isSecretKey = (key: string): boolean => SECRET_KEY.test(key);

/** Hides secret values (by variable name, and passwords inside URLs) for display. Never use the result for saving. */
export function maskEnvText(text: string): string {
  return text
    .split(/(\r?\n)/)
    .map((line) => {
      const m = line.match(/^(\s*(?:export\s+)?)([A-Za-z_][A-Za-z0-9_]*)(\s*=\s*)(.*)$/);
      if (m && isSecretKey(m[2]) && m[4].trim() !== "") return `${m[1]}${m[2]}${m[3]}${MASK}`;
      return line.replace(/(:\/\/[^/\s:@]+:)[^@\s]+@/g, `$1${MASK}@`);
    })
    .join("");
}
