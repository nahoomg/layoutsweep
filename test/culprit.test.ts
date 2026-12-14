import type { Browser, BrowserContext, Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { queryRangesOf } from '../src/breakpoints.js';
import { type LoadOptions, launchBrowser, newContext, openPage, toUrl } from '../src/browser.js';
import { type Candidate, CulpritSession, smallRangeNote } from '../src/culprit.js';
import { detect, References } from '../src/detect.js';
import { collectAt, runCollector, sweepTarget } from '../src/sweep.js';
import type { Culprit, Failure, FailureType } from '../src/types.js';
import { demoPath } from './support/demo.js';
import { runOptions } from './support/options.js';
import { serve, type TestServer } from './support/server.js';

const fast: LoadOptions = { wait: 'load', settle: 0, timeout: 30 };
const args = { ignore: [], limit: 20_000 };

/** Ten candidate declarations in one rule, and one that isn't a candidate. */
const MANY = `<!doctype html><html><head><style>
  .many { width: 1px; min-width: 2px; max-width: 3px; height: 4px; min-height: 5px; flex: 0 0 6px;
    flex-basis: 7px; flex-shrink: 0; white-space: nowrap; left: 8px; right: 9px; color: red; }
</style></head><body><div class="many"></div></body></html>`;

/** A box that sticks out below 400 px. */
const WIDE = `<!doctype html><html><head><style>
  * { margin: 0; padding: 0; }
  .wide { width: 100%; min-width: 400px; height: 20px; background: #c00; }
</style></head><body><div class="wide"></div></body></html>`;

/** The same box, which a script pins at the viewport's width once it's narrower than 400 px. */
const PINNED = `<!doctype html><html><head><style>
  * { margin: 0; padding: 0; }
  .wide { width: 100%; min-width: 400px; height: 20px; background: #c00; }
</style></head><body><div class="wide"></div>
<script>
  const box = document.querySelector('.wide');
  new ResizeObserver(([entry]) => {
    if (entry.contentRect.width < 400) box.style.minWidth = '0px';
  }).observe(box);
</script></body></html>`;

/** Small sweeps of WIDE and PINNED: the box sticks out from 300 to 399. */
const small = runOptions({ min: 300, max: 500, step: 50, height: 300 });
const quick = { ...small, load: fast };

/** A culprit as `source:line selector { property: value } result`. */
function result(c: Culprit): string {
  return `${c.source}:${c.line} ${c.selector} { ${c.property}: ${c.value} } ${c.result}`;
}

/** A failure with only the fields that candidates read. */
function failure(type: FailureType, elements: string[], suffix = ''): Failure {
  return {
    id: `${type}@${elements.join(' | ')}${suffix}`,
    type,
    elements,
    ranges: [[320, 320]],
    detail: '',
    confirmed: true,
    status: null,
    culprits: [],
    note: null,
    screenshot: null,
  };
}

/** What a report shows of a candidate. */
function shown(c: Candidate): string {
  return `${c.source}:${c.line} ${c.selector} { ${c.property}: ${c.value} }`;
}

describe('chromium culprits', () => {
  let browser: Browser;
  let server: TestServer;
  beforeAll(async () => {
    browser = await launchBrowser('chromium');
    server = await serve({ '/many': MANY, '/wide': WIDE, '/pinned': PINNED });
  });
  afterAll(async () => {
    await browser.close();
    await server.close();
  });

  /** Opens `url` at `width` with a culprit session attached before it loads. */
  async function withSession<T>(
    url: string,
    width: number,
    fn: (page: Page, session: CulpritSession, context: BrowserContext) => Promise<T>,
  ): Promise<T> {
    const size = { width, height: 900 };
    const context = await newContext(browser, size);
    try {
      let session: CulpritSession | undefined;
      const page = await openPage(context, url, size, fast, async (p) => {
        session = await CulpritSession.attach(p);
      });
      if (session === undefined) throw new Error('no session');
      return await fn(page, session, context);
    } finally {
      await context.close();
    }
  }

  test("AC4.1 lists the promo's candidate declarations", async () => {
    await withSession(toUrl(demoPath), 359, async (page, session) => {
      const snap = await collectAt(page, 359, 900, args);
      const promo = failure('viewport-protrusion', ['section:nth-of-type(1) > div.promo']);
      // The last rule's last declaration first; `background` and `margin: 0` aren't candidates.
      expect((await session.candidates(promo, snap)).map(shown)).toEqual([
        'demo.html:13 .promo { height: 40px }',
        'demo.html:13 .promo { min-width: 400px }',
        'demo.html:13 .promo { width: 100% }',
      ]);

      // A clipped element's candidates include the descendants that reach past its edge.
      const atBtn = await collectAt(page, 558, 900, args);
      const btn = failure('clipped-content', ['section:nth-of-type(6) > div.btn'], '#x');
      expect((await session.candidates(btn, atBtn)).map(shown)).toEqual([
        'demo.html:41 .btn { height: 30px }',
        'demo.html:41 .btn { white-space: nowrap }',
        'demo.html:41 .btn { width: 25% }',
        'demo.html:42 .btn .label { width: 200px }',
      ]);
    });
  });

  test('AC4.1 at most 8 candidates, from the last declaration back', async () => {
    await withSession(`${server.origin}/many`, 400, async (page, session) => {
      const snap = await collectAt(page, 400, 900, args);
      const candidates = await session.candidates(
        failure('viewport-protrusion', ['div.many']),
        snap,
      );
      expect(candidates.map((c) => `${c.source}:${c.line} ${c.property}: ${c.value}`)).toEqual([
        `${server.origin}/many:3 right: 9px`,
        `${server.origin}/many:3 left: 8px`,
        `${server.origin}/many:3 white-space: nowrap`,
        `${server.origin}/many:3 flex-basis: 7px`,
        `${server.origin}/many:2 flex: 0 0 6px`,
        `${server.origin}/many:2 min-height: 5px`,
        `${server.origin}/many:2 height: 4px`,
        `${server.origin}/many:2 max-width: 3px`,
      ]);
    });
  });

  test('AC4.2 a confirmed culprit is restored and rechecked', async () => {
    await withSession(toUrl(demoPath), 1440, async (page, session) => {
      const refs = new References(new Map([[1440, await collectAt(page, 1440, 900, args)]]));
      const snap = await collectAt(page, 359, 900, args);
      const promo = failure('viewport-protrusion', ['section:nth-of-type(1) > div.promo']);
      const seen: boolean[] = [];
      const present = async (): Promise<boolean> => {
        const found = detect(await runCollector(page, args), refs).some((f) => f.id === promo.id);
        seen.push(found);
        return found;
      };
      const [height, minWidth, width] = await session.candidates(promo, snap);
      if (height === undefined || minWidth === undefined || width === undefined) {
        throw new Error('expected three candidates');
      }
      const before = await session.styleSheetText(minWidth.styleSheetId);

      // Present, gone with the declaration off, and back after the restore.
      expect(await session.prove(minWidth, present)).toBe('confirmed');
      expect(seen).toEqual([true, false, true]);
      expect(await session.styleSheetText(minWidth.styleSheetId)).toBe(before);

      seen.length = 0;
      expect(await session.prove(width, present)).toBe('not-the-cause');
      expect(seen).toEqual([true, true, true]);
      expect(await session.styleSheetText(width.styleSheetId)).toBe(before);
    });
  });

  test("AC4.2 a culprit whose failure doesn't come back is inconclusive", async () => {
    const page = await sweepTarget(browser, `${server.origin}/pinned`, quick);
    expect(page.failures.map((f) => [f.id, f.ranges])).toEqual([
      ['viewport-protrusion@div.wide', [[300, 399]]],
    ]);
    const source = `${server.origin}/pinned`;
    // Switching the height off empties the box, which hides it rather than fixing it (ADR 0005).
    // Switching min-width off lets the script pin the box, so the failure never comes back, and
    // nothing after that can be checked.
    expect(page.failures[0]?.culprits.map(result)).toEqual([
      `${source}:3 .wide { height: 20px } not-the-cause`,
      `${source}:3 .wide { min-width: 400px } inconclusive`,
      `${source}:3 .wide { width: 100% } inconclusive`,
    ]);
    expect(page.warnings).toEqual([
      `viewport-protrusion@div.wide didn't come back after .wide { min-width: 400px } (${source}:3) was restored, so that culprit is inconclusive`,
      `stopped checking culprits of viewport-protrusion@div.wide: it wasn't present at 349 px before .wide { width: 100% } (${source}:3) was switched off`,
    ]);
  });

  test('AC4.5 culprits are skipped in Firefox, WebKit and with --no-culprits', async () => {
    const page = await sweepTarget(browser, `${server.origin}/wide`, { ...quick, culprits: false });
    expect(page.failures.map((f) => [f.id, f.culprits])).toEqual([
      ['viewport-protrusion@div.wide', []],
    ]);
    expect(page.warnings).toEqual(['culprits skipped: turned off (--no-culprits)']);
  });
});

describe.each(['firefox', 'webkit'] as const)('%s culprits', (name) => {
  let browser: Browser;
  let server: TestServer;
  beforeAll(async () => {
    browser = await launchBrowser(name);
    server = await serve({ '/wide': WIDE });
  });
  afterAll(async () => {
    await browser.close();
    await server.close();
  });

  test('AC4.5 culprits are skipped in Firefox, WebKit and with --no-culprits', async () => {
    const page = await sweepTarget(browser, `${server.origin}/wide`, { ...quick, browser: name });
    expect(page.failures.map((f) => [f.id, f.culprits])).toEqual([
      ['viewport-protrusion@div.wide', []],
    ]);
    expect(page.warnings).toEqual([
      `culprits skipped: they need Chromium, and this run used ${name}`,
    ]);
  });
});

describe('small-range notes', () => {
  test('AC4.4 names the media queries around a small range', () => {
    const queries = queryRangesOf([
      '(max-width: 767px)',
      '(min-width: 768px)',
      '(min-width: 769px)',
      '(min-width: 1000px) and (max-width: 1199px)',
    ]);
    expect(smallRangeNote([768, 768], queries)).toBe(
      'no rule applies at 768: `(max-width: 767px)` ends at 767 and `(min-width: 769px)` starts at 769',
    );
    expect(smallRangeNote([1200, 1202], queries)).toBe(
      '`(min-width: 1000px) and (max-width: 1199px)` ends at 1199, just before 1200–1202',
    );
    expect(smallRangeNote([766, 767], queries)).toBe(
      '`(min-width: 768px)` starts at 768, just after 766–767',
    );
    expect(smallRangeNote([500, 501], queries)).toBeNull();
  });
});
