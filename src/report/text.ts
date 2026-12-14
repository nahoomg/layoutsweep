import type { RunResult } from '../sweep.js';
import type { Failure, PageResult, Range } from '../types.js';

/** The label of a failure in text and Markdown reports (SPEC §4.3). */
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

/** A failure's confirmed culprits as `file:line`, and its note. */
function explanation(failure: Failure): string {
  const parts = failure.culprits
    .filter((c) => c.result === 'confirmed')
    .map((c) => `culprit ${c.source}:${c.line} (${c.selector} { ${c.property}: ${c.value} })`);
  if (failure.note !== null) parts.push(failure.note);
  return parts.map((p) => ` · ${p}`).join('');
}

function failureLines(failures: readonly Failure[]): string[] {
  const ranges = failures.map((f) => formatRanges(f.ranges));
  const labels = failures.map(label);
  const rangeWidth = Math.max(0, ...ranges.map((r) => r.length));
  const labelWidth = Math.max(0, ...labels.map((l) => l.length));
  return failures.map(
    (f, i) =>
      `  ${(ranges[i] ?? '').padEnd(rangeWidth)}  ${(labels[i] ?? '').padEnd(labelWidth)}  ` +
      `${f.elements.join(' | ')}: ${f.detail}${explanation(f)}`,
  );
}

function pageLines(page: PageResult, min: number, max: number): string[] {
  const lines = [page.url];
  if (page.error !== null) return [...lines, `  error: ${page.error}`];
  lines[0] = `${page.url} (${page.widths_checked} widths checked, ${min}–${max} px)`;
  if (page.failures.length === 0) {
    lines.push(`  no layout failure found at ${page.widths_checked} widths`);
  } else {
    lines.push(...failureLines(page.failures));
  }
  if (page.resize_only.length > 0) {
    lines.push("  resize-only (didn't reproduce on a fresh load):");
    lines.push(...failureLines(page.resize_only).map((l) => `  ${l}`));
  }
  for (const warning of page.warnings) lines.push(`  warning: ${warning}`);
  return lines;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** The text report (AC6.1): each page, its failures by first width, and a summary line. */
export function renderText(run: RunResult, options: { min: number; max: number }): string {
  const lines: string[] = [];
  for (const page of run.pages) lines.push(...pageLines(page, options.min, options.max), '');
  const failures = run.pages.reduce((n, p) => n + p.failures.length, 0);
  const resizeOnly = run.pages.reduce((n, p) => n + p.resize_only.length, 0);
  const errors = run.pages.filter((p) => p.error !== null).length;
  let summary = `${plural(failures, 'layout failure', 'layout failures')} on ${plural(run.pages.length, 'page', 'pages')}`;
  if (resizeOnly > 0) summary += `, ${resizeOnly} resize-only`;
  if (errors > 0) summary += `, ${plural(errors, 'page', 'pages')} not loaded`;
  lines.push(`${summary} (${run.browser.name} ${run.browser.version}, ${run.seconds} s)`);
  return `${lines.join('\n')}\n`;
}
