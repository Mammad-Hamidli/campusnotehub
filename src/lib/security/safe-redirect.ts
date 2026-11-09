/**
 * Same-origin path check for every `?next=` / `returnTo` style redirect.
 *
 * Checking "starts with / but not //" is not enough. The URL parser removes
 * tab, CR and LF anywhere in its input and treats a backslash as a slash, so
 * `/%09/evil.example`, `/%0A/evil.example` and `/%5Cevil.example` all pass that
 * check and still resolve to https://evil.example/. This rejects whitespace,
 * control characters and backslashes outright, then confirms the result really
 * stays on this origin.
 *
 * Safe to import from client and server code.
 */
const PROBE_ORIGIN = 'https://same-origin.invalid';

export function isSafeInternalPath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 512) return false;
  // One leading slash, then no slash or backslash, and no whitespace,
  // control characters or backslashes anywhere.
  if (!/^\/(?![/\\])[^\s\\\u0000-\u001f\u007f]*$/.test(value)) return false;
  try {
    return new URL(value, PROBE_ORIGIN).origin === PROBE_ORIGIN;
  } catch {
    return false;
  }
}

export function safeInternalPath(value: unknown, fallback: string): string {
  return isSafeInternalPath(value) ? value : fallback;
}
