import { describe, expect, test } from 'vitest';
import { exitCode, type FailOn, main } from '../src/cli.js';
import { diffPage, diffPages, joinPath } from '../src/diff.js';
import { renderHtml } from '../src/report/html.js';
import { toReport } from '../src/report/json.js';
import { renderMarkdown } from '../src/report/markdown.js';
import { renderText } from '../src/report/text.js';
import type { Failure, PageResult, Range, Report } from '../src/types.js';
import { captureIo } from './support/io.js';
import { failure, SAMPLE_OPTIONS } from './support/report.js';
import { serve } from './support/server.js';

const PROMO = 'section:nth-of-type(1) > div.promo';
const NAV = 'section:nth-of-type(4) > nav.nav > a:nth-of-type(4)';
const BTN = 'section:nth-of-type(6) > div.btn';

const promo = (ranges: Range[], more: Partial<Failure> = {}): Failure =>
  failure(
    'viewport-protrusion',
    [PROMO],
    ranges,
    'right edge at 400 px in a 359 px viewport',
    more,
  );
const nav = (ranges: Range[]): Failure => failure('wrapping', [NAV], ranges, 'rows 3+1');
const clipped = (axis: 'x' | 'y', ranges: Range[]): Failure =>
  failure('clipped-content', [BTN], ranges, `clipped on the ${axis} axis`, {
    id: `clipped-content@${BTN}#${axis}`,
  });

function page(url: string, failures: Failure[], more: Partial<PageResult> = {}): PageResult {
  return {
    url,
    path: null,
    breakpoints: [],
    widths_checked: 73,
    warnings: [],
    error: null,
    failures,
    resize_only: [],
    ...more,
  };
}

/** Each failure as `status id ranges`. */
function statuses(result: PageResult): string[] {
  return result.failures.map((f) => `${f.status} ${f.id} ${JSON.stringify(f.ranges)}`);
}

describe('diff', () => {
  test('AC7.1 new, existing and fixed failures', () => {
    const base = page('https://base.example/', [
      promo([[320, 399]]),
      nav([[540, 719]]),
      clipped('x', [[320, 796]]),
      failure('element-protrusion', ['div.badge'], [[768, 956]], 'out of its parent'),
    ]);
    const head = page('https://head.example/', [
      // The same failure with a range that still overlaps the base's: existing.
      promo([[320, 420]]),
      // The same type and element on the other axis: a different failure.
      clipped('y', [[320, 599]]),
      // The same ID, but no overlapping range: new, and the base's is fixed.
      failure('element-protrusion', ['div.badge'], [[1000, 1100]], 'out of its parent'),
    ]);
    const result = diffPage('/', base, head);
    expect(result.url).toBe('https://head.example/');
    expect(result.path).toBe('/');
    expect(statuses(result)).toEqual([
      // In report order: by first width, then by ID (SPEC §4.4).
      'fixed clipped-content@section:nth-of-type(6) > div.btn#x [[320,796]]',
      'new clipped-content@section:nth-of-type(6) > div.btn#y [[320,599]]',
      'existing viewport-protrusion@section:nth-of-type(1) > div.promo [[320,420]]',
      'fixed wrapping@section:nth-of-type(4) > nav.nav > a:nth-of-type(4) [[540,719]]',
      'fixed element-protrusion@div.badge [[768,956]]',
      'new element-protrusion@div.badge [[1000,1100]]',
    ]);
  });

  test('AC7.1 any overlapping range makes a failure existing', () => {
    const base = page('https://base.example/', [
      nav([
        [320, 360],
        [540, 719],
      ]),
    ]);
    const head = page('https://head.example/', [nav([[700, 800]])]);
    expect(statuses(diffPage('/', base, head))).toEqual([
      'existing wrapping@section:nth-of-type(4) > nav.nav > a:nth-of-type(4) [[700,800]]',
    ]);
    // Touching at one width is an overlap; ending just before isn't.
    const touching = page('https://head.example/', [nav([[719, 800]])]);
    expect(diffPage('/', base, touching).failures[0]?.status).toBe('existing');
    const apart = page('https://head.example/', [nav([[720, 800]])]);
    expect(
      statuses(diffPage('/', page('https://base.example/', [nav([[540, 719]])]), apart)),
    ).toEqual([
      'fixed wrapping@section:nth-of-type(4) > nav.nav > a:nth-of-type(4) [[540,719]]',
      'new wrapping@section:nth-of-type(4) > nav.nav > a:nth-of-type(4) [[720,800]]',
    ]);
  });

  test('AC7.1 resize-only failures are listed but take no part', () => {
    const base = page('https://base.example/', [], {
      resize_only: [promo([[320, 399]], { confirmed: false })],
    });
    const head = page('https://head.example/', [promo([[320, 399]])], {
      resize_only: [nav([[540, 719]])].map((f) => ({ ...f, confirmed: false })),
    });
    const result = diffPage('/', base, head);
    // The base's resize-only failure doesn't make the head's confirmed one existing.
    expect(statuses(result)).toEqual([
      'new viewport-protrusion@section:nth-of-type(1) > div.promo [[320,399]]',
    ]);
    // The head's resize-only failure is still listed, without a status.
    expect(result.resize_only.map((f) => [f.id, f.status])).toEqual([[nav([]).id, null]]);
  });

  test('AC7.1 diffPages pairs each path on the base and head sites', () => {
    const paths = ['/', '/pricing'];
    const pages = [
      page('https://base.example/', [promo([[320, 399]])]),
      page('https://base.example/pricing', [], { warnings: ['culprits skipped: no CDP'] }),
      page('https://head.example/', [promo([[320, 399]])]),
      page('https://head.example/pricing', [nav([[540, 719]])]),
    ];
    const result = diffPages(paths, pages);
    expect(result.map((p) => [p.path, p.url, statuses(p)])).toEqual([
      [
        '/',
        'https://head.example/',
        ['existing viewport-protrusion@section:nth-of-type(1) > div.promo [[320,399]]'],
      ],
      [
        '/pricing',
        'https://head.example/pricing',
        ['new wrapping@section:nth-of-type(4) > nav.nav > a:nth-of-type(4) [[540,719]]'],
      ],
    ]);
    // A base page's warning is kept, and says which site it came from.
    expect(result[1]?.warnings).toEqual(['base: culprits skipped: no CDP']);
    expect(() => diffPages(paths, pages.slice(0, 3))).toThrow(
      /no base and head page for \/pricing/,
    );
  });

  test('AC7.1 a page that failed to load on either site has no failures', () => {
    const base = page('https://base.example/', [promo([[320, 399]])], { error: 'HTTP 500' });
    const head = page('https://head.example/', [promo([[320, 399]])]);
    const result = diffPage('/', base, head);
    expect(result.error).toBe('HTTP 500');
    expect(result.failures).toEqual([]);
    expect(exitCode([result], 'new')).toBe(3);
  });

  test('joinPath keeps the site path and joins with one slash', () => {
    expect(joinPath('https://preview.example/app/', '/pricing')).toBe(
      'https://preview.example/app/pricing',
    );
    expect(joinPath('http://127.0.0.1:8001', '/demo.html')).toBe('http://127.0.0.1:8001/demo.html');
    expect(joinPath('http://127.0.0.1:8001/', '/')).toBe('http://127.0.0.1:8001/');
  });

  test('AC7.2 fail-on new', () => {
    const fresh = promo([[320, 399]], { status: 'new' });
    const existing = nav([[540, 719]]);
    existing.status = 'existing';
    const fixed = clipped('x', [[320, 796]]);
    fixed.status = 'fixed';
    const unconfirmedNew = { ...promo([[320, 399]], { status: 'new' }), confirmed: false };
    const cases: [string, Failure[], FailOn, number][] = [
      ['a new failure', [fresh], 'new', 1],
      ['a new failure, never', [fresh], 'never', 0],
      ['only an existing failure', [existing], 'new', 0],
      ['only an existing failure, failure', [existing], 'failure', 1],
      ['only a fixed failure', [fixed], 'new', 0],
      ['only a fixed failure, failure', [fixed], 'failure', 0],
      ['an unconfirmed new failure', [unconfirmedNew], 'new', 0],
      ['existing, fixed and new', [existing, fixed, fresh], 'new', 1],
    ];
    for (const [name, failures, failOn, code] of cases) {
      expect(exitCode([page('https://head.example/', failures)], failOn), name).toBe(code);
    }
  });
});

/** A diff report: one new, one existing and one fixed failure on one path. */
function diffReport(failures: Failure[]): Report {
  const head = page('https://head.example/pricing', failures, { path: '/pricing' });
  const run = { browser: { name: 'chromium' as const, version: '160.0.8195.19' }, seconds: 9.5 };
  return toReport({ ...run, pages: [head], shots: [] }, SAMPLE_OPTIONS, '1.0.0', 'diff');
}

describe('diff reports', () => {
  const statusOf = <T extends Failure>(f: T, status: 'new' | 'existing' | 'fixed'): T => {
    f.status = status;
    return f;
  };

  test('AC7.1 the reports show each status, and count only the head failures', () => {
    const report = diffReport([
      statusOf(promo([[320, 399]]), 'new'),
      statusOf(nav([[540, 719]]), 'existing'),
      statusOf(clipped('x', [[320, 796]]), 'fixed'),
    ]);
    expect(report.verdict).toBe('new-failures');
    expect(report.counts).toEqual({ pages: 1, failures: 2, resize_only: 0 });

    const text = renderText(report, { color: false });
    expect(text).toContain('1 new layout failure on 1 page, 1 existing, 1 fixed');
    expect(text).toContain('  320–399  new       Sideways scroll');
    expect(text).toContain('  320–796  fixed     Clipped');
    expect(text).toContain('  540–719  existing  Wraps');

    const markdown = renderMarkdown(report, { screenshots: null });
    expect(markdown).toContain(
      '## layoutsweep: 1 new layout failure on 1 page, 1 existing, 1 fixed',
    );
    expect(markdown).toContain('**`/pricing`**');
    // The table lists the new failure only, and a line counts the others (SPEC §4.5).
    const rows = markdown
      .split('\n')
      .filter((l) => l.startsWith('| ') && !l.startsWith('| Failure'));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain(PROMO);
    expect(markdown).toContain('Also in the full report: 1 existing, 1 fixed.');

    const html = renderHtml(report);
    expect(html).toContain('<article class="failure new">');
    expect(html).toContain('<article class="failure existing">');
    expect(html).toContain('<article class="failure fixed">');
    expect(html).toContain('<span class="status">fixed</span>');
  });

  test('AC7.1 without new failures, the verdict is no-new-failures', () => {
    const existing = diffReport([statusOf(nav([[540, 719]]), 'existing')]);
    expect(existing.verdict).toBe('no-new-failures');
    expect(existing.counts.failures).toBe(1);
    expect(renderMarkdown(existing, { screenshots: null })).toContain(
      'no new layout failure found at 73 widths',
    );

    // Only fixed failures: the head page itself has none.
    const fixed = diffReport([statusOf(clipped('x', [[320, 796]]), 'fixed')]);
    expect(fixed.verdict).toBe('no-new-failures');
    expect(fixed.counts.failures).toBe(0);
    const text = renderText(fixed, { color: false });
    expect(text).toContain('0 new layout failures on 1 page, 0 existing, 1 fixed');
    expect(text).toContain('no layout failure found at 73 widths');
    expect(renderMarkdown(fixed, { screenshots: null })).toContain(
      'no layout failure found at 73 widths',
    );
    expect(renderHtml(fixed)).toContain('no layout failure found at 73 widths');
  });
});

/** A page with the promo of the demo fixture, optionally too wide, and a box of `wide` px. */
function site(promoTooWide: boolean, wide: number): string {
  return (
    '<!doctype html><html><head><style>body { margin: 0; } ' +
    `.promo { height: 20px;${promoTooWide ? ' min-width: 400px;' : ''} } ` +
    `.wide { height: 20px; width: ${wide}px; }</style></head>` +
    '<body><section><div class="promo"></div></section>' +
    '<section><div class="wide"></div></section></body></html>'
  );
}

describe('cli diff in chromium', () => {
  const quick = ['--min', '320', '--max', '480', '--settle', '0', '--no-culprits'];

  test('diff needs two sites and valid options', async () => {
    const cases: [string[], string][] = [
      [['diff'], 'diff needs --base URL and --head URL'],
      [['diff', '--base', 'http://127.0.0.1:1'], 'diff needs --base URL and --head URL'],
      [
        ['diff', '--base', 'a', '--head', 'b', 'c.html'],
        'diff sweeps --path on --base and --head, and takes no other URLs',
      ],
      [
        ['diff', '--base', 'a', '--head', 'b', '--urls-file', 'urls.txt'],
        'diff sweeps --path on --base and --head, and takes no other URLs',
      ],
      [
        ['diff', '--base', 'a', '--head', 'b', '--path', ' '],
        '--path needs a path, such as /pricing',
      ],
      [
        ['diff', '--base', 'a', '--head', 'b', '--fail-on', 'sometimes'],
        '--fail-on must be new, failure or never for diff, not sometimes',
      ],
      [['diff', '--base', 'ftp://example.com/', '--head', 'b'], 'ftp:'],
      [['check', 'a.html', '--base', 'b'], '--base works only with diff'],
      [['check', 'a.html', '--path', '/'], '--path works only with diff'],
    ];
    for (const [args, message] of cases) {
      const io = captureIo();
      expect(await main(args, io), args.join(' ')).toBe(2);
      expect(io.stdout()).toBe('');
      expect(io.stderr()).toContain(message);
    }
  });

  test('AC7.2 diff fails only on a new failure, on two local sites', async () => {
    const server = await serve({
      '/base/page.html': site(true, 100),
      '/head/page.html': site(true, 450),
      '/fixed/page.html': site(false, 100),
    });
    try {
      const base = `${server.origin}/base`;
      // The promo still sticks out, and the box now does too: one existing, one new.
      const io = captureIo();
      const args = [
        'diff',
        '--base',
        base,
        '--head',
        `${server.origin}/head`,
        '--path',
        'page.html',
      ];
      expect(await main([...args, ...quick, '--json'], io), io.stderr()).toBe(1);
      const report = JSON.parse(io.stdout()) as Report;
      expect(report.verdict).toBe('new-failures');
      expect(report.counts).toEqual({ pages: 1, failures: 2, resize_only: 0 });
      expect(report.pages[0]?.path).toBe('/page.html');
      expect(report.pages[0]?.url).toBe(`${server.origin}/head/page.html`);
      expect(report.pages[0]?.failures.map((f) => [f.status, f.id, f.ranges])).toEqual([
        ['existing', 'viewport-protrusion@section:nth-of-type(1) > div.promo', [[320, 399]]],
        ['new', 'viewport-protrusion@section:nth-of-type(2) > div.wide', [[320, 449]]],
      ]);

      // The same site on both sides: only existing failures, which don't fail by default.
      const same = captureIo();
      expect(
        await main(
          ['diff', '--base', base, '--head', base, '--path', '/page.html', ...quick],
          same,
        ),
      ).toBe(0);
      expect(same.stdout()).toContain('0 new layout failures on 1 page, 1 existing, 0 fixed');

      // The promo is fixed on the head site, and nothing is new.
      const fixed = captureIo();
      const fixedArgs = [
        'diff',
        '--base',
        base,
        '--head',
        `${server.origin}/fixed`,
        '--path',
        '/page.html',
      ];
      expect(await main([...fixedArgs, ...quick], fixed)).toBe(0);
      expect(fixed.stdout()).toContain('0 new layout failures on 1 page, 0 existing, 1 fixed');
      expect(fixed.stdout()).toMatch(/320–399 +fixed +Sideways scroll/);
    } finally {
      await server.close();
    }
  }, 60_000);
});
