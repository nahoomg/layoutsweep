import type { IncomingMessage, ServerResponse } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { launchBrowser, newContext, openPage } from '../src/browser.js';
import { detect, References } from '../src/detect.js';
import { UsageError } from '../src/errors.js';
import { collectAt, mapLimit, sweepTarget, sweepTargets } from '../src/sweep.js';
import { brief } from './support/demo.js';
import { runOptions } from './support/options.js';
import { type Route, serve, type TestServer } from './support/server.js';

/** The demo fixture's grid on its own (SPEC §12.1, F5): two columns at 768 only. */
const GRID = `<!doctype html><html><head><style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; }
  .grid > div { height: 30px; background: #def; }
  @media (max-width: 767px) { .grid { display: block; } }
  @media (min-width: 769px) { .grid { display: flex; } .grid > div { flex: 1; } }
</style></head><body><section class="grid"><div></div><div></div><div></div></section></body></html>`;

/**
 * A bar sized by a script at load, so a narrower viewport only sees it stick out after a resize,
 * and a box that sticks out on any load below 450 px.
 */
const LOAD_ONLY = `<!doctype html><html><head><style>
  * { margin: 0; padding: 0; }
  #bar { height: 20px; background: #c00; }
  .wide { min-width: 450px; height: 20px; background: #0c0; }
</style></head><body><div id="bar"></div><div class="wide"></div>
<script>document.getElementById('bar').style.width = innerWidth + 'px';</script>
</body></html>`;

/** A page that sticks out below `px`, and adds a 2000 px box if it sees another page's cookie. */
function page(name: string, px: number, script: string): string {
  return `<!doctype html><html><head><style>
  * { margin: 0; padding: 0; }
  .${name} { min-width: ${px}px; height: 20px; }
</style></head><body><div class="${name}"></div>
<script>${script}</script></body></html>`;
}

const SLOW = page(
  'slow',
  450,
  `if (document.cookie.includes('shared=1')) document.body.insertAdjacentHTML('beforeend', '<div style="width: 2000px; height: 5px"></div>');`,
);
const FAST = page('fast', 430, `document.cookie = 'shared=1; path=/';`);

const small = runOptions({ min: 400, max: 600, step: 50, height: 300, culprits: false });
const quick = { ...small, load: { ...small.load, settle: 0 } };

describe('chromium sweep', () => {
  let browser: Browser;
  let server: TestServer;
  /**
   * The AC3.5 race. The slow page's first load waits until the fast page has loaded, which only
   * happens when both are swept at once; its later loads wait until the fast page has confirmed,
   * so the slow page finishes last. Each wait gives up after 10 s, so a broken sweep fails the
   * test instead of hanging it.
   */
  const race = { fastLoaded: false, fastConfirmed: false, slowLoads: 0, waits: [] as string[] };

  function slow(_req: IncomingMessage, res: ServerResponse): void {
    const first = race.slowLoads++ === 0;
    const started = Date.now();
    const poll = setInterval(() => {
      const ready = first ? race.fastLoaded : race.fastConfirmed;
      if (!ready && Date.now() - started < 10_000) return;
      clearInterval(poll);
      race.waits.push(`${first ? 'load' : 'reload'} ${ready ? 'released' : 'timed out'}`);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(SLOW);
    }, 10);
  }

  beforeAll(async () => {
    browser = await launchBrowser('chromium');
    server = await serve({
      '/grid': GRID,
      '/load-only': LOAD_ONLY,
      '/slow': slow,
      '/fast': FAST,
    });
  });
  afterAll(async () => {
    await browser.close();
    await server.close();
  });

  test('AC2.5 the grid at 768 only', async () => {
    const result = await sweepTarget(browser, `${server.origin}/grid`, {
      ...quick,
      min: 700,
      max: 840,
      step: 16,
    });
    expect(result.error).toBeNull();
    expect(result.breakpoints).toEqual([768, 769]);
    expect(brief(result.failures)).toEqual([['small-range@section.grid', [[768, 768]], true]]);
    expect(result.failures[0]?.detail).toBe('rows 2+1, between 1+1+1 and 3');
    expect(result.resize_only).toEqual([]);

    // Without the small-range rule, the third child would also wrap at 768 (AC2.4).
    const context = await newContext(browser, { width: 840, height: 300 });
    try {
      const loaded = await openPage(
        context,
        `${server.origin}/grid`,
        { width: 840, height: 300 },
        quick.load,
      );
      const args = { ignore: [], limit: 20_000 };
      const reference = await collectAt(loaded, 840, 300, args);
      const at768 = await collectAt(loaded, 768, 300, args);
      expect(detect(at768, new References(new Map([[840, reference]]))).map((f) => f.id)).toEqual([
        'wrapping@section.grid > div:nth-of-type(3)',
      ]);
    } finally {
      await context.close();
    }
  });

  test('AC1.5 the sweep renders each width once', async () => {
    const renders: number[] = [];
    const log = (line: string): void => {
      const render = /: render (\d+)$/.exec(line);
      if (render !== null) renders.push(Number(render[1]));
    };
    const result = await sweepTarget(browser, `${server.origin}/grid`, {
      ...quick,
      min: 700,
      max: 840,
      step: 16,
      log,
    });
    expect(renders.length).toBeGreaterThan(0);
    expect(new Set(renders).size).toBe(renders.length);
    expect(result.widths_checked).toBe(renders.length);
    // The reference at max comes first; every sampled width follows from narrow to wide.
    expect(renders.slice(0, 4)).toEqual([840, 700, 716, 732]);
  });

  test('AC3.3 a layout computed only on load is resize-only', async () => {
    const result = await sweepTarget(browser, `${server.origin}/load-only`, quick);
    expect(result.error).toBeNull();
    expect(brief(result.failures)).toEqual([
      ['viewport-protrusion@div.wide:nth-of-type(2)', [[400, 449]], true],
    ]);
    expect(brief(result.resize_only)).toEqual([
      ['viewport-protrusion@div#bar', [[400, 599]], false],
    ]);
  });

  test('AC3.5 two pages at once keep the command-line order', async () => {
    Object.assign(race, { fastLoaded: false, fastConfirmed: false, slowLoads: 0, waits: [] });
    const urls = [`${server.origin}/slow`, `${server.origin}/fast`];
    const fast = `${urls[1]}: `;
    const pages = await sweepTargets(browser, urls, {
      ...quick,
      log: (line) => {
        if (!line.startsWith(fast)) return;
        race.fastLoaded = true;
        if (line.startsWith(`${fast}confirm `)) race.fastConfirmed = true;
      },
    });

    // The fast page loaded while the slow page's load was pending, and confirmed before the slow
    // page's confirmation load: the slow page finished last.
    expect(race.waits).toEqual(['load released', 'reload released']);
    expect(pages.map((p) => p.url)).toEqual(urls);
    // Each page has its own context: the slow page loaded after the fast page set its cookie, and
    // never saw it.
    expect(pages.map((p) => brief(p.failures))).toEqual([
      [['viewport-protrusion@div.slow', [[400, 449]], true]],
      [['viewport-protrusion@div.fast', [[400, 429]], true]],
    ]);
  });

  test('an invalid --ignore selector is a usage error', async () => {
    await expect(
      sweepTarget(browser, `${server.origin}/grid`, { ...quick, ignore: ['div['] }),
    ).rejects.toThrow(new UsageError('--ignore: invalid selector: div['));
  });
});

describe('mapLimit', () => {
  test('AC3.5 keeps the order and runs at most N at once', async () => {
    let running = 0;
    let most = 0;
    const out = await mapLimit([40, 5, 25, 1, 10], 2, async (ms) => {
      running++;
      most = Math.max(most, running);
      await sleep(ms);
      running--;
      return ms * 2;
    });
    expect(out).toEqual([80, 10, 50, 2, 20]);
    expect(most).toBe(2);
  });

  test('starts no new item after an error, and throws it', async () => {
    const started: number[] = [];
    const run = mapLimit([1, 2, 3, 4, 5], 2, async (n) => {
      started.push(n);
      await sleep(n === 2 ? 1 : 20);
      if (n === 2) throw new Error('two failed');
      return n;
    });
    await expect(run).rejects.toThrow('two failed');
    expect(started).toEqual([1, 2]);
  });
});
