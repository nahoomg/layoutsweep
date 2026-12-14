import type { Culprit, Failure, PageResult, Range, Report } from '../types.js';

/** The label of a failure in text, Markdown and HTML reports (SPEC §4.3). */
export function label(failure: Failure): string {
  switch (failure.type) {
    case 'viewport-protrusion':
      return 'Sideways scroll';
    case 'element-protrusion':
      return 'Sticks out of its parent';
    case 'collision':
      return 'Overlap';
    case 'wrapping':
      return 'Wraps alone';
    case 'small-range': {
      const [first, last] = failure.ranges[0] ?? [0, 0];
      return `Layout for ${last - first + 1} px`;
    }
    case 'clipped-content':
      return failure.id.endsWith('#y') ? 'Clipped (bottom)' : 'Clipped (right)';
  }
}

/** Ranges as `320–399, 768`. */
export function formatRanges(ranges: readonly Range[]): string {
  return ranges.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ');
}

/** `1 page`, `2 pages`. */
export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** What a page without failures says, in every format (CLAUDE.md, report wording). */
export function noFailure(widths: number): string {
  return `no layout failure found at ${widths} widths`;
}

/** The footer's reminder of what a clean report covers (SPEC §4.5). */
export const SCOPE =
  '"No layout failure found" covers the widths checked, not every state of the page.';

/** True for a `diff` run's report, whose failures carry a status (SPEC §6.10). */
export function isDiff(report: Report): boolean {
  return report.verdict === 'new-failures' || report.verdict === 'no-new-failures';
}

/** How many of a report's failures have a status. */
export function countStatus(report: Report, status: 'new' | 'existing' | 'fixed'): number {
  return report.pages.reduce((n, p) => n + p.failures.filter((f) => f.status === status).length, 0);
}

/**
 * The run in one line: `7 layout failures on 1 page, 2 resize-only, 1 page not loaded`, or for
 * `diff`, `1 new layout failure on 1 page, 6 existing, 1 fixed`.
 */
export function summary(report: Report): string {
  const errors = report.pages.filter((p) => p.error !== null).length;
  const pages = plural(report.counts.pages, 'page', 'pages');
  let line = `${plural(report.counts.failures, 'layout failure', 'layout failures')} on ${pages}`;
  if (isDiff(report)) {
    const fresh = countStatus(report, 'new');
    line = `${plural(fresh, 'new layout failure', 'new layout failures')} on ${pages}`;
    line += `, ${countStatus(report, 'existing')} existing, ${countStatus(report, 'fixed')} fixed`;
  }
  if (report.counts.resize_only > 0) line += `, ${report.counts.resize_only} resize-only`;
  if (errors > 0) line += `, ${plural(errors, 'page', 'pages')} not loaded`;
  return line;
}

/** A page's short name: its path in `diff` mode, a local file's name, or its URL. */
export function pageName(page: PageResult): string {
  if (page.path !== null) return page.path;
  const url = URL.parse(page.url);
  if (url?.protocol === 'file:') {
    const name = decodeURIComponent(url.pathname.split('/').pop() ?? '');
    if (name !== '') return name;
  }
  return page.url;
}

/** A culprit's declaration, as `.promo { min-width: 400px }`. */
export function declaration(culprit: Culprit): string {
  return `${culprit.selector} { ${culprit.property}: ${culprit.value} }`;
}

/** The culprits that switching off proved (AC4.2). */
export function confirmedCulprits(failure: Failure): Culprit[] {
  return failure.culprits.filter((c) => c.result === 'confirmed');
}

const ENGINE_NAMES = { chromium: 'Chromium', firefox: 'Firefox', webkit: 'WebKit' } as const;

/** The browser as `Chromium 160`: its engine and major version. */
export function browserLabel(browser: Report['browser']): string {
  return `${ENGINE_NAMES[browser.name]} ${browser.version.split('.')[0] ?? browser.version}`;
}
