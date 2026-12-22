/**
 * @file src/utils/safeUrl.ts
 * @description URL checks for values that end up in a link or image of another user's screen.
 *
 * `z.string().url()` alone accepts ANY scheme — `javascript:alert(1)`, `data:text/html,…`,
 * `file:///…` — and the WHATWG parser even ignores tabs/newlines inside the scheme
 * (`java\tscript:`), so stored-XSS links survive simple string filters. Only plain http(s)
 * URLs without control characters, whitespace or embedded credentials are accepted here.
 */
export function isHttpUrl(value: unknown): boolean {
  if (typeof value !== "string" || value.length === 0 || value.length > 2048) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0020\u007f"<>\\`]/.test(value)) return false;
  if (!/^https?:\/\//i.test(value)) return false;
  try {
    const u = new URL(value);
    return (u.protocol === "https:" || u.protocol === "http:") && !!u.hostname && !u.username && !u.password;
  } catch {
    return false;
  }
}

export const HTTP_URL_MESSAGE = "Must be an http(s) link";
