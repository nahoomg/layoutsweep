import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Browser, Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { type LoadOptions, launchBrowser, newContext, openPage, toUrl } from '../src/browser.js';
import { collect } from '../src/collect.js';
import { collectAt } from '../src/sweep.js';
import type { CollectArgs, Snapshot } from '../src/types.js';
import { serve, type TestServer } from './support/server.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const fixture = toUrl(join(root, 'fixtures', 'demo.html'));
const fast: LoadOptions = { wait: 'load', settle: 0, timeout: 30 };
const size = { width: 1440, height: 900 };
const all: CollectArgs = { ignore: [], limit: 20_000 };

const SKIPS = `<!doctype html><html><head><title>skips</title></head><body>
<div id="keep">kept</div>
<script>document.body.append(document.createElement('head'));</script>
<style>p { color: red }</style>
<template><div class="in-template"></div></template>
<noscript><div class="in-noscript"></div></noscript>
<svg width="20" height="20"><rect width="10" height="10"></rect><g><circle r="2"></circle></g></svg>
<div class="banner"><p>We use cookies</p></div>
<div class="last"></div>
</body></html>`;

const SELECTORS = `<!doctype html><html><body>
<div id="app"><main><p class="md:flex 2col">text</p></main></div>
<span id="dup"></span><span id="dup"></span>
<i id="1a"></i>
<ul><li>one</li><li class="x">two</li></ul>
</body></html>`;

const OPACITY = `<!doctype html><html><body>
<div class="outer" style="opacity: 0.5"><div class="inner" style="opacity: 0.5"><b>x</b></div></div>
<div class="clear" style="opacity: 0"><span>gone</span></div>
</body></html>`;

describe.each(['chromium', 'firefox', 'webkit'] as const)('%s collector', (name) => {
  let browser: Browser;
  let server: TestServer;
  beforeAll(async () => {
    browser = await launchBrowser(name);
    server = await serve({ '/skips': SKIPS, '/selectors': SELECTORS, '/opacity': OPACITY });
  });
  afterAll(async () => {
    await browser.close();
    await server.close();
  });

  async function withPage<T>(url: string, run: (page: Page) => Promise<T>): Promise<T> {
    const context = await newContext(browser, size);
    try {
      return await run(await openPage(context, url, size, fast));
    } finally {
      await context.close();
    }
  }

  test('AC1.6 skips head, script, style, template, noscript, svg children and ignored elements, and stops at the limit', async () => {
    await withPage(`${server.origin}/skips`, async (page) => {
      const snap = await page.evaluate(collect, { ignore: ['.banner'], limit: 20_000 });
      expect(snap.els.map((e) => e.sel)).toEqual(['div#keep', 'svg', 'div.last:nth-of-type(3)']);
      expect(snap.truncated).toBe(false);
      expect(snap.els.map((e) => e.parent)).toEqual([-1, -1, -1]);

      const exact = await page.evaluate(collect, { ignore: ['.banner'], limit: 3 });
      expect(exact.els).toHaveLength(3);
      expect(exact.truncated).toBe(false);
      const cut = await page.evaluate(collect, { ignore: ['.banner'], limit: 2 });
      expect(cut.els.map((e) => e.sel)).toEqual(['div#keep', 'svg']);
      expect(cut.truncated).toBe(true);

      const unfiltered = await page.evaluate(collect, all);
      expect(unfiltered.els.map((e) => e.sel)).toContain('div.banner:nth-of-type(2) > p');
      await expect(page.evaluate(collect, { ignore: ['div['], limit: 10 })).rejects.toThrow(
        'invalid selector: div[',
      );
    });
  });

  test('AC1.7 builds the fixture selectors, including the id rule and CSS.escape', async () => {
    const snap = await withPage(fixture, (page) => page.evaluate(collect, all));
    const sels = snap.els.map((e) => e.sel);
    for (const expected of [
      'section:nth-of-type(1) > div.promo',
      'section.layout:nth-of-type(2) > div.sidebar:nth-of-type(1) > div.badge-table',
      'section.toolbar:nth-of-type(3) > div.logo:nth-of-type(1)',
      'section.toolbar:nth-of-type(3) > div.search:nth-of-type(2)',
      'section:nth-of-type(4) > nav.nav > a:nth-of-type(4)',
      'section.grid:nth-of-type(5)',
      'section:nth-of-type(6) > div.btn',
      'section:nth-of-type(11) > div.teaser',
    ]) {
      expect(sels).toContain(expected);
    }
    expect(new Set(sels).size).toBe(sels.length);
    const badge = snap.els.findIndex((e) => e.sel.endsWith('div.badge-table'));
    expect(snap.els[snap.els[badge]?.parent ?? -1]?.sel).toBe(
      'section.layout:nth-of-type(2) > div.sidebar:nth-of-type(1)',
    );

    await withPage(`${server.origin}/selectors`, async (page) => {
      const own = await page.evaluate(collect, all);
      expect(own.els.map((e) => e.sel)).toEqual([
        'div#app',
        'div#app > main',
        'div#app > main > p.md\\:flex.\\32 col',
        'span:nth-of-type(1)',
        'span:nth-of-type(2)',
        'i#\\31 a',
        'ul',
        'ul > li:nth-of-type(1)',
        'ul > li.x:nth-of-type(2)',
      ]);
      const counts = await page.evaluate(
        (selectors) => selectors.map((s) => document.querySelectorAll(s).length),
        own.els.map((e) => e.sel),
      );
      expect(counts.every((n) => n === 1)).toBe(true);
    });
  });

  test('records boxes, styles, opacity and clipping at a width', async () => {
    await withPage(fixture, async (page) => {
      const at = (width: number): Promise<Snapshot> => collectAt(page, width, 900, all);
      const find = (snap: Snapshot, sel: string) => {
        const record = snap.els.find((e) => e.sel === sel);
        if (record === undefined) throw new Error(`no ${sel}`);
        return record;
      };
      const wide = await at(1440);
      expect(wide.vw).toBe(1440);
      expect(wide.sw).toBe(1440);
      const promo = find(wide, 'section:nth-of-type(1) > div.promo');
      expect([promo.x, promo.y, promo.w, promo.h]).toEqual([0, 0, 1440, 40]);
      expect(find(wide, 'section:nth-of-type(6) > div.btn')).toMatchObject({
        overflowX: 'hidden',
        overflowY: 'hidden',
        clipOverX: 0,
        clipOverY: 0,
        textOverflow: 'clip',
        lineClamp: 'none',
        clip: 'auto',
      });

      const narrow = await at(320);
      expect(narrow.vw).toBe(320);
      expect(narrow.sw).toBeGreaterThanOrEqual(400);
      expect(find(narrow, 'section:nth-of-type(6) > div.btn').clipOverX).toBe(120);
      expect(find(narrow, 'section:nth-of-type(11) > div.teaser').clipOverY).toBe(10);
      expect(find(narrow, 'section:nth-of-type(10) > span.sr-only').clip).not.toBe('auto');

      const edge = await at(796);
      expect(find(edge, 'section:nth-of-type(6) > div.btn').clipOverX).toBe(1);
      const past = await at(797);
      expect(find(past, 'section:nth-of-type(6) > div.btn').clipOverX).toBeLessThan(1);
    });

    await withPage(`${server.origin}/opacity`, async (page) => {
      const snap = await page.evaluate(collect, all);
      expect(snap.els.map((e) => [e.sel, e.opacity])).toEqual([
        ['div.outer:nth-of-type(1)', 0.5],
        ['div.outer:nth-of-type(1) > div.inner', 0.25],
        ['div.outer:nth-of-type(1) > div.inner > b', 0.25],
        ['div.clear:nth-of-type(2)', 0],
        ['div.clear:nth-of-type(2) > span', 0],
      ]);
    });
  });
});
