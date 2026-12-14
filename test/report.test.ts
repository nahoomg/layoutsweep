import { describe, expect, test } from 'vitest';
import { renderJson, toReport } from '../src/report/json.js';
import { renderText } from '../src/report/text.js';
import { expectGolden } from './support/golden.js';
import { SAMPLE_OPTIONS, sampleReport, sampleRun, stripAnsi } from './support/report.js';

describe('text report', () => {
  test('AC6.1 text report', () => {
    const text = renderText(sampleReport(), { color: false });
    expectGolden('report.txt', text);
    // Failures by first width, with their confirmed culprits as file:line.
    expect(text).toContain(
      '  320–399  Sideways scroll           section:nth-of-type(1) > div.promo: right edge at 400 px in a 359 px viewport · culprit demo.html:13 (.promo { min-width: 400px })',
    );
    expect(text).toContain('  no layout failure found at 81 widths\n');
    expect(text).not.toContain('\x1b[');
  });

  test('AC6.1 the text report is coloured for a terminal', () => {
    const coloured = renderText(sampleReport(), { color: true });
    expect(coloured).toContain('\x1b[31mSideways scroll\x1b[39m');
    expect(coloured).toContain('\x1b[32mno layout failure found at 81 widths\x1b[39m');
    expect(stripAnsi(coloured)).toBe(renderText(sampleReport(), { color: false }));
  });
});

describe('JSON report', () => {
  test('AC6.2 JSON report', () => {
    const report = sampleReport();
    const json = renderJson(report);
    expectGolden('report.json', json);
    expect(JSON.parse(json)).toEqual(report);
    expect(report.verdict).toBe('failures');
    expect(report.counts).toEqual({ pages: 3, failures: 7, resize_only: 1 });
    // Lists of numbers stay on one line, as in SPEC §4.4.
    expect(json).toContain('"ranges": [[320, 399]],');
    expect(json).toContain('"breakpoints": [768, 769],');
  });

  test('AC6.2 a run without confirmed failures has the no-failures verdict', () => {
    const run = sampleRun();
    run.pages = run.pages.slice(1);
    const report = toReport(run, SAMPLE_OPTIONS, '1.0.0');
    expect(report.verdict).toBe('no-failures');
    expect(report.counts).toEqual({ pages: 2, failures: 0, resize_only: 1 });
    expect(Object.keys(report)).toEqual([
      'schema',
      'tool',
      'browser',
      'options',
      'seconds',
      'verdict',
      'counts',
      'pages',
    ]);
  });
});
