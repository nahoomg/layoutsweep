import type { Browser, Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { type LoadOptions, launchBrowser, newContext, openPage } from '../src/browser.js';
import { CulpritSession } from '../src/culprit.js';
import { numberShots, runCollector, sweepLoadedPage, sweepTarget } from '../src/sweep.js';
import type { Failure, PageResult } from '../src/types.js';
import { runOptions } from './support/options.js';
import { serve, type TestServer } from './support/server.js';

const fast: LoadOptions = { wait: 'load', settle: 0, timeout: 30 };

/**
 * Two failures from 400 px: `.wide` scrolls sideways below 450, and `.kid` sticks out of `.box`
 * below 479. The script records every outline added or removed.
 */
const PAGE = `<!doctype html><html><head><style>
  * { margin: 0; padding: 0; }
  .wide { min-width: 450px; height: 40px; background: #eee; }
  .box { width: 50%; height: 100px; margin-top: 60px; background: #f4f4f4; }
  .kid { width: 240px; height: 40px; background: #ddd; }
</style></head><body><div class="wide"></div><div class="box"><div class="kid"></div></div>
<script>
  window.outlines = [];
  new MutationObserver((records) => {
    for (const r of records) {
      for (const n of r.addedNodes) if (n.dataset?.layoutsweep === '') outlines.push('add');
      for (const n of r.removedNodes) if (n.dataset?.layoutsweep === '') outlines.push('remove');
    }
  }).observe(document.documentElement, { childList: true, subtree: true });
</script></body></html>`;

const KID = 'element-protrusion@div.box:nth-of-type(2) > div.kid';
const WIDE = 'viewport-protrusion@div.wide:nth-of-type(1)';
const options = runOptions({ min: 400, max: 600, step: 50, height: 300, load: fast });

/** The boxes of elements in document coordinates, on a fresh load at `width`. */
async function boxesAt(browser: Browser, url: string, width: number, sels: string[]) {
  const size = { width, height: 300 };
  const context = await newContext(browser, size);
  try {
    const page = await openPage(context, url, size, fast);
    return await page.evaluate((selectors) => {
      const root = document.documentElement;
      return {
        page: { width: root.scrollWidth, height: root.scrollHeight },
        boxes: selectors.map((sel) => {
          const r = (document.querySelector(sel) as Element).getBoundingClientRect();
          return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height };
        }),
      };
    }, sels);
  } finally {
    await context.close();
  }
}

/** The colours of a PNG's pixels, decoded by the browser. */
async function pixels(page: Page, png: Buffer, points: [number, number][]): Promise<number[][]> {
  return await page.evaluate(
    async ({ src, at }) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
      ctx.drawImage(img, 0, 0);
      return at.map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data.slice(0, 3)]);
    },
    { src: `data:image/png;base64,${png.toString('base64')}`, at: points },
  );
}

/** A PNG's size, from its header. */
function sizeOf(png: Buffer): [number, number] {
  return [png.readUInt32BE(16), png.readUInt32BE(20)];
}

describe('chromium screenshots', () => {
  let browser: Browser;
  let server: TestServer;
  let url: string;
  beforeAll(async () => {
    browser = await launchBrowser('chromium');
    server = await serve({ '/page': PAGE });
    url = `${server.origin}/page`;
  });
  afterAll(async () => {
    await browser.close();
    await server.close();
  });

  test('AC5.1 one cropped screenshot per confirmed failure', async () => {
    const shots = new Map<Failure, Buffer>();
    const result = await sweepTarget(browser, url, { ...options, culprits: false }, shots);
    expect(result.failures.map((f) => [f.id, f.ranges])).toEqual([
      [KID, [[400, 478]]],
      [WIDE, [[400, 449]]],
    ]);
    expect([...shots.keys()]).toEqual(result.failures);

    const [kid, wide] = result.failures;
    const kidPng = kid === undefined ? undefined : shots.get(kid);
    const widePng = wide === undefined ? undefined : shots.get(wide);
    if (kidPng === undefined || widePng === undefined) throw new Error('missing screenshot');
    const context = await newContext(browser, { width: 400, height: 300 });
    try {
      const decoder = await context.newPage();

      // At 439, the middle of 400–478: the kid in red, its parent in blue, 40 px around both.
      const at439 = await boxesAt(browser, url, 439, ['div.box > div.kid', 'div.box']);
      const [k, b] = at439.boxes;
      if (k === undefined || b === undefined) throw new Error('missing box');
      const x0 = Math.max(0, Math.floor(Math.min(k.x, b.x) - 40));
      const y0 = Math.max(0, Math.floor(Math.min(k.y, b.y) - 40));
      const x1 = Math.min(at439.page.width, Math.ceil(Math.max(k.x + k.w, b.x + b.w) + 40));
      const y1 = Math.min(at439.page.height, Math.ceil(Math.max(k.y + k.h, b.y + b.h) + 40));
      expect(sizeOf(kidPng)).toEqual([x1 - x0, y1 - y0]);
      expect(
        await pixels(decoder, kidPng, [
          [Math.round(k.x + k.w - 1 - x0), Math.round(k.y + k.h / 2 - y0)],
          [Math.round(b.x + b.w / 2 - x0), Math.round(b.y + b.h - 1 - y0)],
          [Math.round(b.x + b.w / 2 - x0), Math.round(b.y + b.h / 2 - y0)],
        ]),
      ).toEqual([
        [255, 0, 0],
        [0, 0, 255],
        [244, 244, 244],
      ]);

      // At 424, the middle of 400–449: the wide box in red, clamped to the page's top and left.
      const at424 = await boxesAt(browser, url, 424, ['div.wide']);
      const [w] = at424.boxes;
      if (w === undefined) throw new Error('missing box');
      expect(w.x).toBe(0);
      expect(sizeOf(widePng)).toEqual([
        Math.min(at424.page.width, Math.ceil(w.x + w.w + 40)),
        Math.ceil(w.y + w.h + 40),
      ]);
      expect(await pixels(decoder, widePng, [[Math.round(w.w / 2), 1]])).toEqual([[255, 0, 0]]);
    } finally {
      await context.close();
    }
  });

  test('AC5.2 outlines are removed after each screenshot', async () => {
    const size = { width: 600, height: 300 };
    const context = await newContext(browser, size);
    try {
      let session: CulpritSession | undefined;
      const page = await openPage(context, url, size, fast, async (p) => {
        session = await CulpritSession.attach(p);
      });
      if (session === undefined) throw new Error('no session');
      const sheets = (): Promise<string[]> =>
        page.evaluate(() =>
          [...document.styleSheets].map((s) => [...s.cssRules].map((r) => r.cssText).join('\n')),
        );
      const before = await sheets();
      const fresh = async (width: number) => {
        const loaded = await openPage(context, url, { width, height: 300 }, fast);
        try {
          return await runCollector(loaded, { ignore: [], limit: 20_000 });
        } finally {
          await loaded.close();
        }
      };
      const shots = new Map<Failure, Buffer>();
      const swept = await sweepLoadedPage(page, options, fresh, { session }, shots);
      expect(swept.failures.map((f) => f.id)).toEqual([KID, WIDE]);
      expect(
        swept.failures.flatMap((f) => f.culprits.filter((c) => c.result === 'confirmed')),
      ).toHaveLength(2);
      expect(shots.size).toBe(2);

      // Two outlines for the kid and its parent, both gone before the wide box gets its one.
      expect(
        await page.evaluate(() => (window as unknown as { outlines: string[] }).outlines),
      ).toEqual(['add', 'add', 'remove', 'remove', 'add', 'remove']);
      expect(await page.locator('[data-layoutsweep]').count()).toBe(0);
      // And every switched-off declaration is back as it was (AC4.2).
      expect(await sheets()).toEqual(before);
    } finally {
      await context.close();
    }
  });
});

describe('screenshot names', () => {
  test('are numbered in report order across pages', () => {
    const failure = (type: Failure['type']): Failure => ({
      id: type,
      type,
      elements: [],
      ranges: [[400, 400]],
      detail: '',
      confirmed: true,
      status: null,
      culprits: [],
      note: null,
      screenshot: null,
    });
    const page = (failures: Failure[]): PageResult => ({
      url: 'file:///x.html',
      path: null,
      breakpoints: [],
      widths_checked: 1,
      warnings: [],
      error: null,
      failures,
      resize_only: [],
    });
    const pages = [
      page([failure('collision'), failure('wrapping')]),
      page([]),
      page([failure('viewport-protrusion')]),
    ];
    const [a, b] = pages[0]?.failures ?? [];
    const [c] = pages[2]?.failures ?? [];
    if (a === undefined || b === undefined || c === undefined) throw new Error('missing failure');
    const png = Buffer.from('png');
    const shots = numberShots(
      pages,
      new Map([
        [c, png],
        [a, png],
        [b, png],
      ]),
    );
    expect(shots.map((s) => s.path)).toEqual([
      'shots/01-collision.png',
      'shots/02-wrapping.png',
      'shots/03-viewport-protrusion.png',
    ]);
    expect([a, b, c].map((f) => f.screenshot)).toEqual(shots.map((s) => s.path));
  });
});
