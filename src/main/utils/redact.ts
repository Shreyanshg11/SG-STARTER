const RULES: [RegExp, string][] = [
  [/(\/\/)([^/\s:@]+):([^@\s]+)@/g, "$1***:***@"],
  [/(_authToken\s*=\s*)\S+/gi, "$1***"],
  [/(Authorization:\s*(?:Bearer|Basic|token)\s+)\S+/gi, "$1***"],
  [/(--(?:password|token|api-key|apikey|secret)[= ])\S+/gi, "$1***"],
  [/\b(npm_[A-Za-z0-9]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}|sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})\b/g, "***"],
  [/\b([A-Z0-9_]*(?:PASSWORD|PASSWD|SECRET|TOKEN|API_?KEY|ACCESS_KEY|PRIVATE_KEY)[A-Z0-9_]*)\s*[=:]\s*\S+/gi, "$1=***"],
];

/** Removes credentials (URL passwords, auth tokens, key=value secrets) from text before it is logged or shown. */
export function redactSecrets(text: string): string {
  return RULES.reduce((t, [re, rep]) => t.replace(re, rep), text);
}
