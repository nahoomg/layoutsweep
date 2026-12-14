import { describe, expect, test } from 'vitest';
import { renderHtml } from '../src/report/html.js';
import { renderJson, toReport } from '../src/report/json.js';
import { renderMarkdown, shortSelector } from '../src/report/markdown.js';
import { redactPages, scrubber, secretsOf } from '../src/report/redact.js';
import { renderText } from '../src/report/text.js';
import type { Report } from '../src/types.js';
import { expectGolden } from './support/golden.js';
import {
  failure,
  forbiddenWordsIn,
  SAMPLE_OPTIONS,
  sampleReport,
  sampleRun,
  stripAnsi,
} from './support/report.js';

const ARTIFACT = "Screenshots are in this run's `layoutsweep-report` artifact.";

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

describe('Markdown report', () => {
  test('AC6.4 Markdown marker and table', () => {
    const md = renderMarkdown(sampleReport(), { screenshots: ARTIFACT });
    expectGolden('report.md', md);
    const lines = md.split('\n');
    expect(lines[0]).toBe('<!-- layoutsweep-report -->');
    expect(lines[1]).toBe(
      '## layoutsweep: 7 layout failures on 3 pages, 1 resize-only, 1 page not loaded',
    );
    expect(lines).toContain('**`demo.html`** (116 widths checked, 320–1440 px)');
    expect(lines).toContain('| Failure | Element | Widths | Culprit |');
    // The three rows of SPEC §4.5's example.
    expect(lines).toContain(
      '| Sideways scroll | `section:nth-of-type(1) > div.promo` | 320–399 | `.promo { min-width: 400px }` (demo.html:13) |',
    );
    expect(lines).toContain(
      '| Sticks out of its parent | `… > div.sidebar:nth-of-type(1) > div.badge-table` | 768–956 | `.badge-table { width: 240px }` (demo.html:18) |',
    );
    expect(lines).toContain(
      '| Layout for 1 px | `section.grid:nth-of-type(5)` | 768 | no rule applies at 768: `(max-width: 767px)` ends at 767 and `(min-width: 769px)` starts at 769 |',
    );
    // An overlap lists both elements in one cell, and a failure without a culprit says so.
    expect(lines).toContain(
      '| Overlap | `section.toolbar:nth-of-type(3) > div.logo:nth-of-type(1)`<br>`section.toolbar:nth-of-type(3) > div.search:nth-of-type(2)` | 320–419 | — |',
    );
    expect(lines).toContain(ARTIFACT);
    expect(lines.at(-2)).toBe(
      '<sub>layoutsweep 1.0.0 · Chromium 160 · "No layout failure found" covers the widths checked, not every state of the page.</sub>',
    );
  });

  test('AC6.4 a page lists at most 20 failures', () => {
    const report: Report = sampleReport();
    const [page] = report.pages;
    if (page === undefined) throw new Error('no page');
    page.failures = Array.from({ length: 25 }, (_, i) =>
      failure('wrapping', [`ul.menu > li:nth-of-type(${i + 1})`], [[320 + i, 400]], 'rows 3+1'),
    );
    const md = renderMarkdown(report, { screenshots: null });
    expect(md.split('\n').filter((l) => l.startsWith('| Wraps alone |'))).toHaveLength(20);
    expect(md).toContain('| Wraps alone | `ul.menu > li:nth-of-type(20)` | 339–400 | — |\n\n');
    expect(md).toContain('\n…and 5 more in the full report.\n');
    // Without screenshots, nothing points to them.
    expect(md).not.toContain('Screenshots');
  });

  test('AC6.4 a selector longer than 60 characters keeps its last parts', () => {
    expect(
      shortSelector('section.layout:nth-of-type(2) > div.sidebar:nth-of-type(1) > div.badge-table'),
    ).toBe('… > div.sidebar:nth-of-type(1) > div.badge-table');
    const fits = 'section.toolbar:nth-of-type(3) > div.logo:nth-of-type(1)';
    expect(shortSelector(fits)).toBe(fits);
    const deep = Array.from({ length: 12 }, (_, i) => `div.level-${i}`).join(' > ');
    const short = shortSelector(deep);
    expect(short).toBe('… > div.level-8 > div.level-9 > div.level-10 > div.level-11');
    expect(short.length).toBeLessThanOrEqual(60);
    expect(`… > div.level-7 > ${short.slice(4)}`.length).toBeGreaterThan(60);
    // A last part that alone is too long is kept whole.
    const long = `div.${'x'.repeat(70)}`;
    expect(shortSelector(long)).toBe(long);
    expect(shortSelector(`main > ${long}`)).toBe(`… > ${long}`);
  });

  test('AC6.4 pipes, backticks and markup in page text stay inside their cells', () => {
    const report = sampleReport();
    const [page] = report.pages;
    if (page === undefined) throw new Error('no page');
    page.failures = [
      failure('viewport-protrusion', ['div.a\\|b'], [[320, 330]], 'right edge', {
        culprits: [
          {
            selector: '.a\\|b',
            property: 'width',
            value: '400px',
            source: 'https://cdn.example/x.css?v=`1`',
            line: 3,
            result: 'confirmed',
          },
        ],
      }),
    ];
    page.warnings = ['culprits skipped: <script>'];
    const md = renderMarkdown(report, { screenshots: null });
    expect(md).toContain(
      '| Sideways scroll | `div.a\\\\|b` | 320–330 | `.a\\\\|b { width: 400px }` (https://cdn.example/x.css?v=`1`:3) |',
    );
    expect(md).toContain('- warning: culprits skipped: &lt;script>');
  });
});

describe('HTML report', () => {
  test('AC6.3 HTML report', () => {
    const html = renderHtml(sampleReport());
    expectGolden('report.html', html);
    expect(html).not.toMatch(
      /<script|<link|@import|@font-face|url\(|https?:\/\/[^\s<]*\.(?:png|css|js)/i,
    );
    // Each screenshot loads from the report's own shots/ directory.
    expect(html.match(/<img src="shots\/\d\d-[a-z-]+\.png"/g)).toHaveLength(7);
  });
});

describe('every format', () => {
  test('AC6.6 no forbidden words in any format', () => {
    const report = sampleReport();
    const outputs = {
      text: renderText(report, { color: false }),
      json: renderJson(report),
      markdown: renderMarkdown(report, { screenshots: ARTIFACT }),
      html: renderHtml(report),
    };
    for (const [format, text] of Object.entries(outputs)) {
      expect(forbiddenWordsIn(text), format).toEqual([]);
    }
    // A page without findings says so in every format, in the same words.
    for (const [format, text] of Object.entries(outputs)) {
      if (format !== 'json') expect(text, format).toContain('no layout failure found at 81 widths');
    }
  });
});

describe('redaction', () => {
  test('cookie and header values are scrubbed from page text', () => {
    const secrets = secretsOf(
      { session: 'abc+def/ghi=', consent: '1' },
      { Authorization: 'Bearer tok.en-123', 'X-Mode': 'on' },
    );
    const scrub = scrubber(secrets);
    expect(scrub('a abc+def/ghi= b')).toBe('a [redacted] b');
    // The URL-encoded form, and a bearer token on its own.
    expect(scrub('style.css?s=abc%2Bdef%2Fghi%3D')).toBe('style.css?s=[redacted]');
    expect(scrub('Bearer tok.en-123, then tok.en-123')).toBe('[redacted], then [redacted]');
    // Values of 1 to 3 characters would match ordinary text such as widths.
    expect(secrets).not.toContain('1');
    expect(secrets).not.toContain('on');
    expect(scrub('320–1440 px on 1 page')).toBe('320–1440 px on 1 page');
    // Every string in the pages is scrubbed; numbers and the structure stay.
    const [page] = redactPages(sampleReport().pages, scrubber(['demo.html']));
    expect(page?.url).toBe('file:///work/fixtures/[redacted]');
    expect(page?.failures[3]?.culprits[1]).toEqual({
      selector: '.promo',
      property: 'min-width',
      value: '400px',
      source: '[redacted]',
      line: 13,
      result: 'confirmed',
    });
    expect(page?.failures[3]?.ranges).toEqual([[320, 399]]);
  });
});
