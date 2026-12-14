import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { toUrl } from '../src/browser.js';
import { main } from '../src/cli.js';
import type { Report } from '../src/types.js';
import { brief, DEMO_FAILURES, demoPath } from './support/demo.js';
import { captureIo } from './support/io.js';
import { forbiddenWordsIn } from './support/report.js';

const SLOW = 120_000;

/** One `check` run through the CLI: its exit code, what it printed, and its JSON report. */
interface CliRun {
  code: number;
  stdout: string;
  stderr: string;
  report: Report;
}

describe('demo fixture end to end in chromium', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'layoutsweep-e2e-'));
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  /** Runs `check` on the demo fixture, writing every report (SPEC §12.4 step 1). */
  async function check(json: string, html: string, markdown: string): Promise<CliRun> {
    const io = captureIo();
    const code = await main(
      [
        'check',
        demoPath,
        '--write',
        `json=${join(dir, json)}`,
        '--write',
        `html=${join(dir, html)}`,
        '--write',
        `markdown=${join(dir, markdown)}`,
      ],
      io,
    );
    const report = JSON.parse(readFileSync(join(dir, json), 'utf8')) as Report;
    return { code, stdout: io.stdout(), stderr: io.stderr(), report };
  }

  /** The first run, shared by the tests that read it. */
  let first: Promise<CliRun> | undefined;
  function firstRun(): Promise<CliRun> {
    first ??= check('r1.json', 'html', 'r.md');
    return first;
  }

  test(
    'AC3.2 the demo fixture gives the expected ranges',
    async () => {
      const page = (await firstRun()).report.pages[0];
      expect(page?.error).toBeNull();
      expect(page?.url).toBe(toUrl(demoPath));
      expect(page?.breakpoints).toEqual([768, 769]);
      expect(brief(page?.failures ?? [])).toEqual(
        DEMO_FAILURES.map(([id, ranges]) => [id, ranges, true]),
      );
      // Nothing for the decoys N1–N4, and nothing that only shows after a resize.
      expect(page?.resize_only).toEqual([]);
      expect(page?.warnings).toEqual([]);
    },
    SLOW,
  );

  test(
    'AC6.2 the JSON report has the counts, the verdict, and exit code 1',
    async () => {
      const { code, report, stderr } = await firstRun();
      expect(code).toBe(1);
      expect(stderr).toBe('');
      expect(report.schema).toBe(1);
      expect(report.browser.name).toBe('chromium');
      expect(report.options).toEqual({ min: 320, max: 1440, step: 16, height: 900 });
      expect(report.counts).toEqual({ pages: 1, failures: 7, resize_only: 0 });
      expect(report.verdict).toBe('failures');
    },
    SLOW,
  );

  test(
    "AC4.3 the demo fixture's culprits",
    async () => {
      const page = (await firstRun()).report.pages[0];
      const culprits = (id: string): string[] =>
        (page?.failures.find((f) => f.id === id)?.culprits ?? []).map(
          (c) => `${c.source}:${c.line} ${c.selector} { ${c.property}: ${c.value} } ${c.result}`,
        );
      expect(culprits('viewport-protrusion@section:nth-of-type(1) > div.promo')).toEqual([
        // Without its height the empty promo is hidden, not fixed (ADR 0005).
        'demo.html:13 .promo { height: 40px } not-the-cause',
        'demo.html:13 .promo { min-width: 400px } confirmed',
        'demo.html:13 .promo { width: 100% } not-the-cause',
      ]);
      expect(
        culprits(
          'element-protrusion@section.layout:nth-of-type(2) > div.sidebar:nth-of-type(1) > div.badge-table',
        ),
      ).toContain('demo.html:18 .badge-table { width: 240px } confirmed');
      // Every confirmed culprit on the page (SPEC §12.3).
      expect(
        page?.failures.flatMap((f) =>
          f.culprits
            .filter((c) => c.result === 'confirmed')
            .map(
              (c) => `${f.type} ${c.source}:${c.line} ${c.selector} { ${c.property}: ${c.value} }`,
            ),
        ),
      ).toEqual([
        'clipped-content demo.html:56 .teaser { height: 40px }',
        'clipped-content demo.html:56 .teaser { width: 50% }',
        'clipped-content demo.html:41 .btn { width: 25% }',
        'clipped-content demo.html:42 .btn .label { width: 200px }',
        'viewport-protrusion demo.html:13 .promo { min-width: 400px }',
        'element-protrusion demo.html:18 .badge-table { width: 240px }',
      ]);
      expect(page?.warnings).toEqual([]);
    },
    SLOW,
  );

  test(
    'AC4.4 the small-range media query pair',
    async () => {
      const grid = (await firstRun()).report.pages[0]?.failures.find(
        (f) => f.id === 'small-range@section.grid:nth-of-type(5)',
      );
      expect(grid?.culprits).toEqual([]);
      expect(grid?.note).toBe(
        'no rule applies at 768: `(max-width: 767px)` ends at 767 and `(min-width: 769px)` starts at 769',
      );
    },
    SLOW,
  );

  test(
    'AC6.3 the HTML report has seven screenshots, and AC6.4 the Markdown starts with the marker',
    async () => {
      const { report } = await firstRun();
      expect(existsSync(join(dir, 'html', 'index.html'))).toBe(true);
      const shots = readdirSync(join(dir, 'html', 'shots')).sort();
      expect(shots).toEqual([
        '01-clipped-content.png',
        '02-clipped-content.png',
        '03-collision.png',
        '04-viewport-protrusion.png',
        '05-wrapping.png',
        '06-element-protrusion.png',
        '07-small-range.png',
      ]);
      expect(report.pages[0]?.failures.map((f) => f.screenshot)).toEqual(
        shots.map((name) => `shots/${name}`),
      );
      const markdown = readFileSync(join(dir, 'r.md'), 'utf8').split('\n');
      expect(markdown[0]).toBe('<!-- layoutsweep-report -->');
      expect(markdown[1]).toBe('## layoutsweep: 7 layout failures on 1 page');
      expect(markdown).toContain('Screenshots are in the HTML report.');
    },
    SLOW,
  );

  test(
    'AC3.4 two runs give the same JSON',
    async () => {
      const one = (await firstRun()).report;
      const two = (await check('r2.json', 'html2', 'r2.md')).report;
      expect({ ...two, seconds: 0 }).toEqual({ ...one, seconds: 0 });
    },
    SLOW,
  );

  test(
    'check prints the seven failures with their ranges and exits 1',
    async () => {
      const { code, stdout } = await firstRun();
      expect(code).toBe(1);
      const lines = stdout.split('\n');
      expect(lines[0]).toMatch(
        /^file:\/\/\S+\/fixtures\/demo\.html \(\d+ widths checked, 320–1440 px\)$/,
      );
      expect(lines.slice(1, 8).map((l) => l.replace(/ +/g, ' ').trim())).toEqual([
        '320–599 Clipped (bottom) section:nth-of-type(11) > div.teaser: 10 px of content hidden at the bottom · culprit demo.html:56 (.teaser { height: 40px }) · culprit demo.html:56 (.teaser { width: 50% })',
        '320–796 Clipped (right) section:nth-of-type(6) > div.btn: 60.5 px of content hidden at the right · culprit demo.html:41 (.btn { width: 25% }) · culprit demo.html:42 (.btn .label { width: 200px })',
        '320–419 Overlap section.toolbar:nth-of-type(3) > div.logo:nth-of-type(1) | section.toolbar:nth-of-type(3) > div.search:nth-of-type(2): overlap of 51 × 40 px',
        '320–399 Sideways scroll section:nth-of-type(1) > div.promo: right edge at 400 px in a 359 px viewport · culprit demo.html:13 (.promo { min-width: 400px })',
        '540–719 Wraps alone section:nth-of-type(4) > nav.nav > a:nth-of-type(4): rows 3+1',
        '768–956 Sticks out of its parent section.layout:nth-of-type(2) > div.sidebar:nth-of-type(1) > div.badge-table: out of section.layout:nth-of-type(2) > div.sidebar:nth-of-type(1) by 24.5 px · culprit demo.html:18 (.badge-table { width: 240px })',
        '768 Layout for 1 px section.grid:nth-of-type(5): rows 2+1, between 1+1+1 and 3 · no rule applies at 768: `(max-width: 767px)` ends at 767 and `(min-width: 769px)` starts at 769',
      ]);
      expect(lines.slice(8)).toEqual([
        '',
        expect.stringMatching(/^7 layout failures on 1 page \(chromium [\d.]+, [\d.]+ s\)$/),
        '',
      ]);
    },
    SLOW,
  );

  test(
    'AC6.6 no forbidden words in any format',
    async () => {
      const { stdout } = await firstRun();
      const outputs = {
        text: stdout,
        json: readFileSync(join(dir, 'r1.json'), 'utf8'),
        markdown: readFileSync(join(dir, 'r.md'), 'utf8'),
        html: readFileSync(join(dir, 'html', 'index.html'), 'utf8'),
      };
      for (const [format, text] of Object.entries(outputs)) {
        expect(forbiddenWordsIn(text), format).toEqual([]);
      }
    },
    SLOW,
  );
});
