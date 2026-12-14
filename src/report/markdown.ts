import type { Failure, PageResult, Report } from '../types.js';
import {
  browserLabel,
  confirmedCulprits,
  declaration,
  formatRanges,
  isDiff,
  label,
  noFailure,
  pageName,
  SCOPE,
  summary,
} from './common.js';

/** The Markdown report's first line, which the Action finds its earlier comment by (AC6.4). */
export const MARKER = '<!-- layoutsweep-report -->';

/** The most failures a page's table lists (SPEC §4.5). */
export const MAX_ROWS = 20;

/** The longest selector a table shows in full (SPEC §4.5). */
export const MAX_SELECTOR = 60;

/** How the Markdown report is written. */
export interface MarkdownOptions {
  /** The sentence that says where the screenshots are, or null when there's no HTML report. */
  screenshots: string | null;
}

/**
 * A selector that fits in 60 characters: a longer one keeps as many of its last parts as fit
 * after a leading `… > ` (SPEC §4.5), and at least its last part.
 */
export function shortSelector(selector: string): string {
  if (selector.length <= MAX_SELECTOR) return selector;
  const parts = selector.split(' > ');
  let kept = parts.length - 1;
  while (kept > 1) {
    const longer = `… > ${parts.slice(kept - 1).join(' > ')}`;
    if (longer.length > MAX_SELECTOR) break;
    kept--;
  }
  return kept === 0 ? selector : `… > ${parts.slice(kept).join(' > ')}`;
}

/** Text as a code span, with a longer fence when the text has backticks of its own. */
function code(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  const pad = longest > 0 ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

/** Page text outside code spans, kept from turning into HTML. */
function plain(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
}

/** A table cell: one line, with its pipes escaped. */
function cell(text: string): string {
  return text.replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|');
}

function row(failure: Failure): string {
  const elements = failure.elements.map((s) => code(shortSelector(s))).join('<br>');
  const why = confirmedCulprits(failure).map(
    (c) => `${code(declaration(c))} (${c.source}:${c.line})`,
  );
  if (failure.note !== null) why.push(failure.note);
  const cells = [label(failure), elements, formatRanges(failure.ranges), why.join('<br>') || '—'];
  return `| ${cells.map(cell).join(' | ')} |`;
}

function pageLines(page: PageResult, report: Report): string[] {
  const name = `**${code(pageName(page))}**`;
  if (page.error !== null) return [`${name}: ${plain(page.error)}`];
  const { min, max } = report.options;
  const lines = [`${name} (${page.widths_checked} widths checked, ${min}–${max} px)`, ''];
  // In `diff` mode the table lists only new failures, and a line counts the others (SPEC §4.5).
  const diff = isDiff(report);
  const listed = diff ? page.failures.filter((f) => f.status === 'new') : page.failures;
  const existing = page.failures.filter((f) => f.status === 'existing').length;
  if (listed.length === 0) {
    lines.push(
      existing > 0
        ? `no new layout failure found at ${page.widths_checked} widths`
        : noFailure(page.widths_checked),
    );
  } else {
    lines.push('| Failure | Element | Widths | Culprit |', '|---|---|---|---|');
    for (const failure of listed.slice(0, MAX_ROWS)) lines.push(row(failure));
    const more = listed.length - MAX_ROWS;
    if (more > 0) lines.push('', `…and ${more} more in the full report.`);
  }
  const fixed = page.failures.filter((f) => f.status === 'fixed').length;
  if (diff && existing + fixed > 0) {
    lines.push('', `Also in the full report: ${existing} existing, ${fixed} fixed.`);
  }
  const resizeOnly = page.resize_only.length;
  if (resizeOnly === 1) {
    lines.push(
      '',
      "1 resize-only failure, which didn't reproduce on a fresh load, is in the full report.",
    );
  } else if (resizeOnly > 1) {
    lines.push(
      '',
      `${resizeOnly} resize-only failures, which didn't reproduce on a fresh load, are in the full report.`,
    );
  }
  if (page.warnings.length > 0) {
    lines.push('', ...page.warnings.map((w) => `- warning: ${plain(w)}`));
  }
  return lines;
}

/**
 * The Markdown report, the PR comment (SPEC §4.5): the marker, a heading with the counts, then
 * each page's failures as a table of at most 20 rows, and a footer that says what it covers.
 */
export function renderMarkdown(report: Report, options: MarkdownOptions): string {
  const lines = [MARKER, `## layoutsweep: ${summary(report)}`, ''];
  for (const page of report.pages) lines.push(...pageLines(page, report), '');
  const shots = report.pages.some((p) => p.failures.some((f) => f.screenshot !== null));
  if (shots && options.screenshots !== null) lines.push(options.screenshots, '');
  lines.push(
    `<sub>layoutsweep ${report.tool.version} · ${browserLabel(report.browser)} · ${SCOPE}</sub>`,
  );
  return `${lines.join('\n')}\n`;
}
