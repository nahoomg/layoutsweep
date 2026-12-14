import { pathToFileURL } from 'node:url';
import { type Browser, chromium } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';

const fixtureUrl = pathToFileURL(new URL('../fixtures/demo.html', import.meta.url).pathname).href;

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser.close();
});

/** Measures the fixture at one width with plain Playwright, no layoutsweep code. */
async function measure(width: number) {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  try {
    const page = await context.newPage();
    await page.goto(fixtureUrl);
    return await page.evaluate(() => {
      const box = (selector: string): DOMRect => {
        const element = document.querySelector(selector);
        if (element === null) throw new Error(`missing ${selector}`);
        return element.getBoundingClientRect();
      };
      const tops = (selector: string): number[] =>
        Array.from(document.querySelectorAll(selector), (e) => e.getBoundingClientRect().top);
      const root = document.documentElement;
      const sidebar = box('.sidebar');
      const badge = box('.badge-table');
      const chips = Array.from(document.querySelectorAll('.chips > span'), (e) =>
        e.getBoundingClientRect(),
      );
      return {
        sideways: root.scrollWidth - root.clientWidth,
        badgeInside:
          badge.left >= sidebar.left &&
          badge.right <= sidebar.right &&
          badge.top >= sidebar.top &&
          badge.bottom <= sidebar.bottom,
        logoRight: box('.logo').right,
        searchLeft: box('.search').left,
        navTops: tops('.nav > a'),
        gridTops: tops('.grid > div'),
        labelRight: box('.btn .label').right,
        buttonRight: box('.btn').right,
        chipsBottom: Math.max(...chips.map((r) => r.bottom)),
        teaserBottom: box('.teaser').bottom,
      };
    });
  } finally {
    await context.close();
  }
}

test("premise: the fixture's widest layout is clean and 320 scrolls sideways", async () => {
  const wide = await measure(1440);
  expect(wide.sideways).toBe(0);
  expect(wide.badgeInside).toBe(true);
  expect(wide.logoRight).toBeLessThanOrEqual(wide.searchLeft);
  expect(wide.navTops).toHaveLength(4);
  expect(new Set(wide.navTops).size).toBe(1);
  expect(wide.gridTops).toHaveLength(3);
  expect(new Set(wide.gridTops).size).toBe(1);
  expect(wide.labelRight).toBeLessThanOrEqual(wide.buttonRight);
  expect(wide.chipsBottom).toBeLessThanOrEqual(wide.teaserBottom);

  const narrow = await measure(320);
  expect(narrow.sideways).toBeGreaterThanOrEqual(1);
});
