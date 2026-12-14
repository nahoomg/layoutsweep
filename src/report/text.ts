import type { Failure, PageResult, Report } from '../types.js';
import { confirmedCulprits, formatRanges, label, noFailure, summary } from './common.js';

/** How the text report looks. */
export interface TextOptions {
  /** ANSI colours, for a terminal (SPEC §4.1). */
  color: boolean;
}

const STYLES = { bold: [1, 22], red: [31, 39], green: [32, 39], yellow: [33, 39] } as const;

type Paint = (style: keyof typeof STYLES, text: string) => string;

function painter(color: boolean): Paint {
  if (!color) return (_style, text) => text;
  return (style, text) => `\x1b[${STYLES[style][0]}m${text}\x1b[${STYLES[style][1]}m`;
}

/** A failure's confirmed culprits as `file:line`, and its note. */
function explanation(failure: Failure): string {
  const parts = confirmedCulprits(failure).map(
    (c) => `culprit ${c.source}:${c.line} (${c.selector} { ${c.property}: ${c.value} })`,
  );
  if (failure.note !== null) parts.push(failure.note);
  return parts.map((p) => ` · ${p}`).join('');
}

/** A label's colour: red for a failure, green for a fixed one, yellow for the rest. */
function styleOf(failure: Failure): 'red' | 'green' | 'yellow' {
  if (!failure.confirmed || failure.status === 'existing') return 'yellow';
  return failure.status === 'fixed' ? 'green' : 'red';
}

/**
 * One line per failure: ranges, `diff` status, label and elements in aligned columns, then the
 * detail and the confirmed culprits.
 */
function failureLines(failures: readonly Failure[], paint: Paint): string[] {
  const ranges = failures.map((f) => formatRanges(f.ranges));
  const labels = failures.map(label);
  const rangeWidth = Math.max(0, ...ranges.map((r) => r.length));
  const labelWidth = Math.max(0, ...labels.map((l) => l.length));
  const statusWidth = Math.max(0, ...failures.map((f) => (f.status ?? '').length));
  return failures.map((f, i) => {
    const name = labels[i] ?? '';
    const status = statusWidth === 0 ? '' : `${(f.status ?? '').padEnd(statusWidth)}  `;
    return (
      `  ${(ranges[i] ?? '').padEnd(rangeWidth)}  ${status}` +
      `${paint(styleOf(f), name)}${' '.repeat(labelWidth - name.length)}  ` +
      `${f.elements.join(' | ')}: ${f.detail}${explanation(f)}`
    );
  });
}

function pageLines(page: PageResult, report: Report, paint: Paint): string[] {
  if (page.error !== null)
    return [paint('bold', page.url), `  ${paint('red', 'error:')} ${page.error}`];
  const { min, max } = report.options;
  const lines = [
    `${paint('bold', page.url)} (${page.widths_checked} widths checked, ${min}–${max} px)`,
  ];
  // In `diff` mode, fixed failures come from the base site: the page itself has none of them.
  if (page.failures.every((f) => f.status === 'fixed')) {
    lines.push(`  ${paint('green', noFailure(page.widths_checked))}`);
  }
  lines.push(...failureLines(page.failures, paint));
  if (page.resize_only.length > 0) {
    lines.push(`  ${paint('yellow', "resize-only (didn't reproduce on a fresh load):")}`);
    lines.push(...failureLines(page.resize_only, paint).map((l) => `  ${l}`));
  }
  for (const warning of page.warnings) lines.push(`  ${paint('yellow', 'warning:')} ${warning}`);
  return lines;
}

/**
 * The text report (AC6.1): each page with its failures by first width, each with its ranges,
 * label, elements, detail and confirmed culprits, then a summary line.
 */
export function renderText(report: Report, options: TextOptions): string {
  const paint = painter(options.color);
  const lines: string[] = [];
  for (const page of report.pages) lines.push(...pageLines(page, report, paint), '');
  lines.push(
    `${paint('bold', summary(report))} (${report.browser.name} ${report.browser.version}, ${report.seconds} s)`,
  );
  return `${lines.join('\n')}\n`;
}
