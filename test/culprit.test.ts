import type { Browser, BrowserContext, Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { type LoadOptions, launchBrowser, newContext, openPage, toUrl } from '../src/browser.js';
import { type Candidate, CulpritSession } from '../src/culprit.js';
import { collectAt } from '../src/sweep.js';
import type { Failure, FailureType } from '../src/types.js';
import { demoPath } from './support/demo.js';
import { serve, type TestServer } from './support/server.js';

const fast: LoadOptions = { wait: 'load', settle: 0, timeout: 30 };
const args = { ignore: [], limit: 20_000 };

/** Ten candidate declarations in one rule, and one that isn't a candidate. */
const MANY = `<!doctype html><html><head><style>
  .many { width: 1px; min-width: 2px; max-width: 3px; height: 4px; min-height: 5px; flex: 0 0 6px;
    flex-basis: 7px; flex-shrink: 0; white-space: nowrap; left: 8px; right: 9px; color: red; }
</style></head><body><div class="many"></div></body></html>`;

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
    server = await serve({ '/many': MANY });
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
});
