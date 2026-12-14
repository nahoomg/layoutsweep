import type { PageResult } from '../types.js';

/** What a cookie or header value shows as (SPEC §7). */
export const REDACTED = '[redacted]';

/**
 * Values shorter than this match ordinary report text, such as `1` in every width, so they
 * aren't scrubbed from page text. layoutsweep itself never prints a value of any length.
 */
export const SHORTEST_SECRET = 4;

/**
 * The strings to scrub for the `--cookie` and `--header` values: each value, the credentials of
 * a `Bearer TOKEN`-style value, and their URL-encoded forms, longest first.
 */
export function secretsOf(
  cookies: Record<string, string>,
  headers: Record<string, string>,
): string[] {
  const found = new Set<string>();
  for (const raw of [...Object.values(cookies), ...Object.values(headers)]) {
    const value = raw.trim();
    const credentials = /^\S+\s+(\S+)$/.exec(value)?.[1];
    for (const secret of [value, credentials]) {
      if (secret === undefined || secret.length < SHORTEST_SECRET) continue;
      found.add(secret);
      found.add(encodeURIComponent(secret));
    }
  }
  return [...found].sort((a, b) => b.length - a.length);
}

/** A function that replaces every secret in a text with `[redacted]`. */
export function scrubber(secrets: readonly string[]): (text: string) => string {
  if (secrets.length === 0) return (text) => text;
  const pattern = new RegExp(
    secrets.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'),
    'g',
  );
  return (text) => text.replace(pattern, REDACTED);
}

/** Scrubs every string in a value made of plain objects, arrays and primitives. */
function scrubAll<T>(value: T, scrub: (text: string) => string): T {
  if (typeof value === 'string') return scrub(value) as T;
  if (Array.isArray(value)) return value.map((v: unknown) => scrubAll(v, scrub)) as T;
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]: [string, unknown]) => [k, scrubAll(v, scrub)]),
    ) as T;
  }
  return value;
}

/**
 * The pages with every secret scrubbed from their text: URLs, selectors, details, culprits,
 * notes, warnings and errors. Pages can show a cookie or header value in their own markup.
 */
export function redactPages(
  pages: readonly PageResult[],
  scrub: (text: string) => string,
): PageResult[] {
  return pages.map((page) => scrubAll(page, scrub));
}
