/**
 * Same-origin redirect targets, safe to use on the server and in the browser.
 *
 * Browsers strip tabs and newlines from URLs and treat `\` like `/`, so
 * `/\tevil.com` or `/\evil.com` can turn into `//evil.com`. Anything with
 * whitespace, control characters or backslashes is rejected, and the rest must
 * resolve to this origin.
 */

const BASE = "http://aoa.invalid";

export function validateRedirectUrl(
  raw: string | null | undefined,
  fallback = "/tasks"
): string {
  if (!raw) {
    return fallback;
  }
  if (/[\s\u0000-\u001f\u007f\\]/.test(raw)) {
    return fallback;
  }
  if (!raw.startsWith("/") || raw.startsWith("//")) {
    return fallback;
  }
  let parsed: URL;
  try {
    parsed = new URL(raw, BASE);
  } catch {
    return fallback;
  }
  if (parsed.origin !== BASE) {
    return fallback;
  }
  const target = `${parsed.pathname}${parsed.search}${parsed.hash}`;
  return target.startsWith("//") ? fallback : target;
}
