import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  breakpointsOf,
  parseMediaText,
  queryRangesOf,
  readMediaTexts,
  sampledWidths,
} from '../src/breakpoints.js';
import { type LoadOptions, launchBrowser, newContext, openPage, toUrl } from '../src/browser.js';
import { css, serve, type TestServer } from './support/server.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const fixture = toUrl(join(root, 'fixtures', 'demo.html'));
const fast: LoadOptions = { wait: 'load', settle: 0, timeout: 30 };
const size = { width: 1440, height: 900 };

const sorted = (text: string): number[] =>
  [...parseMediaText(text).breakpoints].sort((a, b) => a - b);

test('AC1.4 parses every row of the breakpoint table', () => {
  // min-width: X gives ⌈X⌉; max-width: X gives ⌊X⌋ + 1.
  expect(sorted('(min-width: 600px)')).toEqual([600]);
  expect(sorted('(min-width: 600.5px)')).toEqual([601]);
  expect(sorted('(max-width: 767px)')).toEqual([768]);
  expect(sorted('(max-width: 767.98px)')).toEqual([768]);
  // width >= X and X <= width give ⌈X⌉.
  expect(sorted('(width >= 600px)')).toEqual([600]);
  expect(sorted('(600.2px <= width)')).toEqual([601]);
  // width > X and X < width give ⌊X⌋ + 1.
  expect(sorted('(width > 600px)')).toEqual([601]);
  expect(sorted('(600.5px < width)')).toEqual([601]);
  // width <= X and X >= width give ⌊X⌋ + 1.
  expect(sorted('(width <= 600px)')).toEqual([601]);
  expect(sorted('(600.5px >= width)')).toEqual([601]);
  // width < X and X > width give ⌈X⌉.
  expect(sorted('(width < 600px)')).toEqual([600]);
  expect(sorted('(600.5px > width)')).toEqual([601]);
  // A <= width <= B and the other mixes give both ends.
  expect(sorted('(400px <= width <= 700px)')).toEqual([400, 701]);
  expect(sorted('(400px < width < 700px)')).toEqual([401, 700]);
  expect(sorted('(700px >= width > 400px)')).toEqual([401, 701]);
  expect(sorted('(400px<=width<700px)')).toEqual([400, 700]);
  // em and rem count as 16 px; other units are ignored.
  expect(sorted('(min-width: 48em)')).toEqual([768]);
  expect(sorted('(max-width: 30rem)')).toEqual([481]);
  expect(sorted('(min-width: 50vw)')).toEqual([]);
  expect(sorted('(min-width: 10ch)')).toEqual([]);
  expect(sorted('(min-width: 0)')).toEqual([0]);
  // Other features aren't widths.
  expect(sorted('(orientation: portrait) and (min-height: 600px)')).toEqual([]);
  expect(sorted('(min-device-width: 600px)')).toEqual([]);
  // Lists, conditions, nesting and case.
  expect(sorted('screen and (min-width: 600px), print and (max-width: 300px)')).toEqual([301, 600]);
  expect(sorted('not all and (min-width: 600px)')).toEqual([600]);
  expect(sorted('((min-width: 500px) or (max-width: 200px))')).toEqual([201, 500]);
  expect(sorted('(MIN-WIDTH: 600PX)')).toEqual([600]);
});

test('AC1.4 gives each plain query its range of widths', () => {
  expect(parseMediaText('(max-width: 767px)').queries).toEqual([
    { text: '(max-width: 767px)', from: null, to: 767 },
  ]);
  expect(parseMediaText('(min-width: 769px)').queries).toEqual([
    { text: '(min-width: 769px)', from: 769, to: null },
  ]);
  expect(
    parseMediaText('screen and (min-width: 400px) and (width < 700px), print').queries,
  ).toEqual([{ text: 'screen and (min-width: 400px) and (width < 700px)', from: 400, to: 699 }]);
  expect(parseMediaText('not all and (min-width: 600px)').queries).toEqual([]);
  expect(queryRangesOf(['(max-width: 767px)', '(max-width: 767px)'])).toHaveLength(1);
});

test('AC1.3 sampled widths for the fixture', () => {
  const texts = ['(min-width: 768px)', '(max-width: 767px)', '(min-width: 769px)'];
  const breakpoints = breakpointsOf(texts, 320, 1440);
  expect(breakpoints).toEqual([768, 769]);
  const widths = sampledWidths(320, 1440, 16, breakpoints);
  expect(widths).toHaveLength(73);
  expect(widths.slice(0, 3)).toEqual([320, 336, 352]);
  expect(widths.filter((w) => w >= 752 && w <= 784)).toEqual([752, 767, 768, 769, 784]);
  expect(widths.at(-1)).toBe(1440);
  // max is always sampled, and breakpoints stay inside [min, max].
  expect(sampledWidths(320, 1000, 100, [320, 1001, 100])).toEqual([
    320, 420, 520, 620, 720, 820, 920, 1000,
  ]);
  expect(sampledWidths(320, 1000, 100, [321])).toEqual([
    320, 321, 420, 520, 620, 720, 820, 920, 1000,
  ]);
  expect(
    breakpointsOf(['(max-width: 319px)', '(min-width: 1441px)', '(min-width: 320px)'], 320, 1440),
  ).toEqual([320]);
});

const NESTED = `<!doctype html><html><head>
<link rel="stylesheet" href="/linked.css" media="(min-width: 650px)">
<link rel="stylesheet" href="CROSS/cross.css">
<style>
  .n { color: blue; @media (min-width: 42em) { color: red; } }
  @supports (display: grid) { @media (max-width: 599px) { .s { color: red; } } }
  @layer base { @media (width >= 700px) { .l { color: red; } } }
  .c { container-type: inline-size; }
  @container (min-width: 10px) { @media (min-width: 900px) { .k { color: red; } } }
</style>
</head><body><div class="c"><p class="k">nested</p></div></body></html>`;

describe('breakpoints in the browser', () => {
  let main: TestServer;
  let other: TestServer;
  beforeAll(async () => {
    other = await serve({ '/cross.css': css('@media (min-width: 1000px) { .x { color: red; } }') });
    main = await serve({
      '/nested': NESTED.replace('CROSS', other.origin),
      '/linked.css': css('@import url(/imported.css) (min-width: 660px); .q { color: red; }'),
      '/imported.css': css('@media (max-width: 900px) { .w { color: red; } }'),
    });
  });
  afterAll(async () => {
    await main.close();
    await other.close();
  });

  const sameOrigin = [600, 650, 660, 672, 700, 900, 901];

  describe('chromium', () => {
    let browser: Browser;
    beforeAll(async () => {
      browser = await launchBrowser('chromium');
    });
    afterAll(async () => {
      await browser.close();
    });

    test("AC1.4 reads a cross-origin stylesheet's media queries through CDP", async () => {
      const context = await newContext(browser, size);
      try {
        const page = await openPage(context, `${main.origin}/nested`, size, fast);
        const media = await readMediaTexts(page);
        expect(media.warnings).toEqual([]);
        expect(media.texts).toContain('(min-width: 1000px)');
        expect(breakpointsOf(media.texts, 320, 1440)).toEqual([...sameOrigin, 1000]);
        // The CSSOM itself can't read the cross-origin sheet.
        expect(
          await page.evaluate(() =>
            [...document.styleSheets].some((sheet) => {
              try {
                return sheet.cssRules.length < 0;
              } catch {
                return true;
              }
            }),
          ),
        ).toBe(true);
      } finally {
        await context.close();
      }
    });

    test('AC1.3 the fixture has breakpoints 768 and 769 and 73 sampled widths', async () => {
      const context = await newContext(browser, size);
      try {
        const page = await openPage(context, fixture, size, fast);
        const { texts, warnings } = await readMediaTexts(page);
        expect(warnings).toEqual([]);
        const breakpoints = breakpointsOf(texts, 320, 1440);
        expect(breakpoints).toEqual([768, 769]);
        expect(sampledWidths(320, 1440, 16, breakpoints)).toHaveLength(73);
      } finally {
        await context.close();
      }
    });
  });

  describe.each(['firefox', 'webkit'] as const)('%s', (name) => {
    let browser: Browser;
    beforeAll(async () => {
      browser = await launchBrowser(name);
    });
    afterAll(async () => {
      await browser.close();
    });

    test('AC1.4 walks the CSSOM in Firefox and WebKit and warns about cross-origin sheets', async () => {
      const context = await newContext(browser, size);
      try {
        const page = await openPage(context, `${main.origin}/nested`, size, fast);
        const media = await readMediaTexts(page);
        expect(breakpointsOf(media.texts, 320, 1440)).toEqual(sameOrigin);
        expect(media.warnings).toEqual([
          `skipped the media queries of the cross-origin stylesheet ${other.origin}/cross.css: ${name} can't read them`,
        ]);

        const onFixture = await openPage(context, fixture, size, fast);
        const fromFixture = await readMediaTexts(onFixture);
        expect(breakpointsOf(fromFixture.texts, 320, 1440)).toEqual([768, 769]);
      } finally {
        await context.close();
      }
    });
  });
});
