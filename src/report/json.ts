import type { RunResult } from '../sweep.js';
import type { Report } from '../types.js';

/** The sweep options a report records (SPEC §4.4). */
export interface ReportOptions {
  min: number;
  max: number;
  step: number;
  height: number;
}

/**
 * The JSON report of a `check` run (SPEC §4.4): the run's pages in command-line order, with the
 * counts and the verdict. Every other format is rendered from it.
 */
export function toReport(run: RunResult, options: ReportOptions, version: string): Report {
  const failures = run.pages.reduce((n, p) => n + p.failures.length, 0);
  return {
    schema: 1,
    tool: { name: 'layoutsweep', version },
    browser: run.browser,
    options: { min: options.min, max: options.max, step: options.step, height: options.height },
    seconds: run.seconds,
    verdict: failures > 0 ? 'failures' : 'no-failures',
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
