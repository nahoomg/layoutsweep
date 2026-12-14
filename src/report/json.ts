import type { RunResult } from '../sweep.js';
import type { Report, Verdict } from '../types.js';

/** The sweep options a report records (SPEC §4.4). */
export interface ReportOptions {
  min: number;
  max: number;
  step: number;
  height: number;
}

/** `failures` or `no-failures` for `check`; `new-failures` or `no-new-failures` for `diff`. */
function verdictOf(mode: 'check' | 'diff', failures: number, fresh: number): Verdict {
  if (mode === 'diff') return fresh > 0 ? 'new-failures' : 'no-new-failures';
  return failures > 0 ? 'failures' : 'no-failures';
}

/**
 * The JSON report of a run (SPEC §4.4): its pages in command-line order, with the counts and the
 * verdict. In `diff` mode the failures counted are the head's, new and existing, and the verdict
 * says whether any is new. Every other format is rendered from it.
 */
export function toReport(
  run: RunResult,
  options: ReportOptions,
  version: string,
  mode: 'check' | 'diff' = 'check',
): Report {
  const present = run.pages.flatMap((p) => p.failures.filter((f) => f.status !== 'fixed'));
  const failures = present.length;
  const fresh = present.filter((f) => f.status === 'new').length;
  return {
    schema: 1,
    tool: { name: 'layoutsweep', version },
    browser: run.browser,
    options: { min: options.min, max: options.max, step: options.step, height: options.height },
    seconds: run.seconds,
    verdict: verdictOf(mode, failures, fresh),
    counts: {
      pages: run.pages.length,
      failures,
      resize_only: run.pages.reduce((n, p) => n + p.resize_only.length, 0),
    },
    pages: run.pages,
  };
}

/** The JSON report as text, with lists of numbers (ranges, breakpoints) on one line. */
export function renderJson(report: Report): string {
  return `${stringify(report, '')}\n`;
}

/** A number, or a list of numbers. */
function isNumbers(value: unknown): boolean {
  return (
    typeof value === 'number' || (Array.isArray(value) && value.every((v) => typeof v === 'number'))
  );
}

/** Like `JSON.stringify(value, null, 2)`, but keeps lists of numbers, and lists of them, inline. */
function stringify(value: unknown, indent: string): string {
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    if (value.every(isNumbers)) return `[${value.map((v) => stringify(v, '')).join(', ')}]`;
    return `[\n${value.map((v) => inner + stringify(v, inner)).join(',\n')}\n${indent}]`;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    if (entries.length === 0) return '{}';
    const lines = entries.map(([k, v]) => `${inner}${JSON.stringify(k)}: ${stringify(v, inner)}`);
    return `{\n${lines.join(',\n')}\n${indent}}`;
  }
  return JSON.stringify(value) ?? 'null';
}
