import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { main, runDemo } from '../src/cli.js';
import { DEMO_FIXTURE, demoDifferences } from '../src/demo.js';
import type { PageResult, Report } from '../src/types.js';
import { brief, DEMO_FAILURES } from './support/demo.js';
import { captureIo } from './support/io.js';
import { failure, sampleRun } from './support/report.js';

const SLOW = 120_000;
const PROMO = 'viewport-protrusion@section:nth-of-type(1) > div.promo';

/** The demo fixture's page as a Chromium run records it, as a fresh copy. */
function recorded(): PageResult {
  const page = sampleRun().pages[0];
  if (page === undefined) throw new Error('the sample run has no demo page');
  return page;
}

/** The path of the HTML report that the demo printed. */
function reportPath(text: string): string {
  const path = /^HTML report: (.+)$/m.exec(text)?.[1];
  if (path === undefined) throw new Error(`no HTML report path in: ${text}`);
  return path;
}

describe('demo results', () => {
  test('AC9.1 a run that matches SPEC §12.2, AC4.3 and AC4.4 has no differences', () => {
    expect(demoDifferences(recorded())).toEqual([]);
  });

  test('AC9.1 each difference from the expected results is named', () => {
    const page = recorded();
    const [teaser, btn, , promo, , badge, grid] = page.failures;
    if (!teaser || !btn || !promo || !badge || !grid) throw new Error('unexpected sample');
    btn.ranges = [[320, 793]];
    for (const c of promo.culprits) if (c.property === 'width') c.result = 'confirmed';
    for (const c of badge.culprits) if (c.property === 'width') c.result = 'inconclusive';
    grid.note = null;
    page.failures = page.failures.filter((f) => f !== teaser);
    page.failures.push(failure('wrapping', ['ul.chips > li:nth-of-type(3)'], [[768, 768]], 'x'));
    page.resize_only = [failure('collision', ['a', 'b'], [[500, 510]], 'x', { confirmed: false })];
    expect(demoDifferences(page)).toEqual([
      'clipped-content@section:nth-of-type(6) > div.btn#x at 320–793, expected 320–796',
      'missing: clipped-content@section:nth-of-type(11) > div.teaser#y at 320–599',
      'unexpected: wrapping@ul.chips > li:nth-of-type(3) at 768',
      'unexpected resize-only: collision@a | b at 500–510',
      `demo.html:13 .promo { width: 100% } is a confirmed culprit of ${PROMO}`,
      "demo.html:18 .badge-table { width: 240px } isn't a confirmed culprit of element-protrusion@section.layout:nth-of-type(2) > div.sidebar:nth-of-type(1) > div.badge-table",
      'small-range@section.grid:nth-of-type(5) has the note null',
    ]);
  });

  test('AC9.1 a page that failed to load is a difference', () => {
    const page = { ...recorded(), error: 'HTTP 404', failures: [] };
    expect(demoDifferences(page)).toEqual(["the page couldn't be swept: HTTP 404"]);
  });

  test('the demo takes only --json', async () => {
    const io = captureIo();
    expect(await main(['demo', '--min', '400'], io)).toBe(2);
    expect(io.stdout()).toBe('');
    expect(io.stderr()).toContain("Unknown option '--min'");
  });
});

describe('demo in chromium', () => {
  const made: string[] = [];
  afterAll(() => {
    for (const dir of made) rmSync(dir, { recursive: true, force: true });
  });

  let first: Promise<{ code: number; seconds: number; out: string; err: string }> | undefined;
  /** One run of the bundled demo, shared by the tests that check it. */
  function firstRun(): Promise<{ code: number; seconds: number; out: string; err: string }> {
    first ??= (async () => {
      const io = captureIo();
      const start = performance.now();
      const code = await runDemo([], io);
      const seconds = (performance.now() - start) / 1000;
      made.push(dirname(reportPath(io.stdout())));
      return { code, seconds, out: io.stdout(), err: io.stderr() };
    })();
    return first;
  }

  test(
    'AC9.1 the demo matches the expected results',
    async () => {
      const run = await firstRun();
      expect(run.code, run.err).toBe(0);
      expect(run.err).toBe('');
      // The text report, then the HTML report's path.
      expect(run.out).toMatch(
        /\n7 layout failures on 1 page \(chromium [^)]+\)\nHTML report: .+\n$/,
      );
      for (const [id] of DEMO_FAILURES) {
        const elements = id.slice(id.indexOf('@') + 1).replace(/#[xy]$/, '');
        expect(run.out).toContain(elements);
      }
      const index = reportPath(run.out);
      expect(index).toBe(join(dirname(index), 'index.html'));
      expect(dirname(index).startsWith(join(tmpdir(), 'layoutsweep-demo-'))).toBe(true);
      expect(readFileSync(index, 'utf8')).toContain('<!doctype html>');
      expect(readdirSync(join(dirname(index), 'shots'))).toHaveLength(7);
    },
    SLOW,
  );

  test(
    'AC9.2 the demo takes under 60 seconds',
    async () => {
      const run = await firstRun();
      expect(run.code).toBe(0);
      expect(run.seconds).toBeLessThan(60);
    },
    SLOW,
  );

  test(
    'AC9.1 a mismatch exits 4',
    async () => {
      // The fixture without `.promo { min-width: 400px }`, on the same line, so every other
      // failure and line number stays as it is.
      const dir = mkdtempSync(join(tmpdir(), 'layoutsweep-demo-test-'));
      made.push(dir);
      const html = readFileSync(DEMO_FIXTURE, 'utf8');
      const changed = html.replace(' min-width: 400px;', '');
      expect(changed.split('\n')).toHaveLength(html.split('\n').length);
      expect(changed).not.toBe(html);
      const copy = join(dir, 'demo.html');
      writeFileSync(copy, changed);

      const io = captureIo();
      expect(await runDemo(['--json'], io, copy)).toBe(4);
      // With --json, stdout carries the JSON report alone, and the path goes to stderr.
      const report = JSON.parse(io.stdout()) as Report;
      expect(brief(report.pages[0]?.failures ?? [])).toEqual(
        DEMO_FAILURES.filter(([id]) => id !== PROMO).map(([id, ranges]) => [id, ranges, true]),
      );
      const index = reportPath(io.stderr());
      made.push(dirname(index));
      expect(existsSync(index)).toBe(true);
      expect(io.stderr()).toContain(
        "layoutsweep: the demo didn't reproduce; please open an issue\n" +
          `  missing: ${PROMO} at 320–399\n`,
      );
    },
    SLOW,
  );
});
