import { InternalError } from './errors.js';
import { compareFailures } from './sweep.js';
import type { Failure, PageResult } from './types.js';

/** True when some range of `a` overlaps some range of `b`. */
function overlaps(a: Failure, b: Failure): boolean {
  return a.ranges.some(([a1, a2]) => b.ranges.some(([b1, b2]) => a1 <= b2 && b1 <= a2));
}

/**
 * Joins a site and a path: `https://preview.example.com/app` and `/pricing` give
 * `https://preview.example.com/app/pricing`, keeping the site's own path.
 */
export function joinPath(site: string, path: string): string {
  return `${site.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

/**
 * Compares one path's base and head pages (SPEC §6.10, AC7.1). Each confirmed head failure is
 * `existing` when the base has a confirmed failure with the same ID (type, selectors and, for
 * clipped content, axis) and an overlapping range, and `new` otherwise. Each confirmed base
 * failure without such a match is `fixed`. Resize-only failures take no part.
 *
 * Returns the head page with `path` set, its failures and the fixed ones in report order, and the
 * base page's warnings and error too. It sets `status` on the failures it's given, so screenshots
 * taken during the sweep stay attached to them.
 */
export function diffPage(path: string, base: PageResult, head: PageResult): PageResult {
  const warnings = [
    ...head.warnings,
    ...base.warnings.filter((w) => !head.warnings.includes(w)).map((w) => `base: ${w}`),
  ];
  const errors = [head.error, base.error].filter((e): e is string => e !== null);
  if (errors.length > 0) {
    return { ...head, path, warnings, error: errors.join('; '), failures: [], resize_only: [] };
  }
  const baseFailures = base.failures.filter((f) => f.confirmed);
  const matched = new Set<Failure>();
  for (const failure of head.failures) {
    if (!failure.confirmed) continue;
    const match = baseFailures.find((b) => b.id === failure.id && overlaps(b, failure));
    if (match === undefined) {
      failure.status = 'new';
    } else {
      failure.status = 'existing';
      matched.add(match);
    }
  }
  const fixed = baseFailures.filter((b) => !matched.has(b));
  for (const failure of fixed) failure.status = 'fixed';
  return {
    ...head,
    path,
    warnings,
    failures: [...head.failures.filter((f) => f.confirmed), ...fixed].sort(compareFailures),
  };
}

/**
 * Pairs the pages of a `diff` run, swept as every base path and then every head path, and
 * compares each pair (SPEC §6.10).
 */
export function diffPages(paths: readonly string[], pages: readonly PageResult[]): PageResult[] {
  return paths.map((path, i) => {
    const base = pages[i];
    const head = pages[paths.length + i];
    if (base === undefined || head === undefined) {
      throw new InternalError(`diff: no base and head page for ${path}`);
    }
    return diffPage(path, base, head);
  });
}
