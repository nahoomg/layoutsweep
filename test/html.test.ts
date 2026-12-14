import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type Browser, chromium } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { renderHtml } from '../src/report/html.js';
import { sampleReport } from './support/report.js';

/** A 1×1 PNG, standing in for a screenshot. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

describe('HTML report in chromium', () => {
  let browser: Browser;
  let dir: string;
  beforeAll(async () => {
    browser = await chromium.launch();
    dir = mkdtempSync(join(tmpdir(), 'layoutsweep-html-'));
  });
  afterAll(async () => {
    await browser.close();
    rmSync(dir, { recursive: true, force: true });
  });

  /** Opens an HTML file from disk, waits for its images, and returns every URL it requested. */
  async function open(name: string, html: string) {
    const path = join(dir, name);
    writeFileSync(path, html);
    const context = await browser.newContext();
    const requests: string[] = [];
    context.on('request', (request) => {
      requests.push(request.url());
    });
    const page = await context.newPage();
    await page.goto(pathToFileURL(path).href);
    await page.waitForFunction(() => [...document.images].every((img) => img.complete));
    return { context, page, requests };
  }

  test('AC6.3 the HTML report makes no external request', async () => {
    const report = sampleReport();
    mkdirSync(join(dir, 'shots'), { recursive: true });
    const shots = report.pages.flatMap((p) => p.failures).map((f) => f.screenshot ?? '');
    for (const shot of shots) writeFileSync(join(dir, shot), PNG);
    const { context, page, requests } = await open('index.html', renderHtml(report));
    try {
      expect(requests.filter((url) => !url.startsWith('file:'))).toEqual([]);
      // The page itself and its seven screenshots, all from disk.
      expect(requests.map((url) => url.slice(pathToFileURL(dir).href.length + 1))).toEqual([
        'index.html',
        ...shots,
      ]);
      const cards = await page.$$eval('article.failure', (articles) =>
        articles.map((a) => ({
          marks: [...a.querySelectorAll('.bar span')].map((s) => s.textContent),
          shot: (a.querySelector('img') as HTMLImageElement | null)?.naturalWidth ?? 0,
          culprits: [...a.querySelectorAll('tbody tr')].map((r) => r.textContent),
        })),
      );
      // Each failure: a bar with its ranges marked, its screenshot, and its culprits.
      expect(cards.map((c) => c.marks)).toEqual([
        ['320–599'],
        ['320–796'],
        ['320–419'],
        ['320–399'],
        ['540–719'],
        ['768–956'],
        ['768'],
      ]);
      expect(cards.map((c) => c.shot)).toEqual([1, 1, 1, 1, 1, 1, 1]);
      expect(cards[3]?.culprits).toEqual([
        '.promo { height: 40px }demo.html:13not-the-cause',
        '.promo { min-width: 400px }demo.html:13confirmed',
        '.promo { width: 100% }demo.html:13not-the-cause',
      ]);
      // The shaded part of a bar sits at its range: 768 of 320–1440 starts 40% along.
      const bar = await page
        .locator('article.failure')
        .nth(5)
        .locator('.bar')
        .evaluate((el) => {
          const outer = el.getBoundingClientRect();
          const mark = (el.firstElementChild as HTMLElement).getBoundingClientRect();
          return {
            left: (mark.left - outer.left) / outer.width,
            width: mark.width / outer.width,
          };
        });
      expect(bar.left).toBeCloseTo((768 - 320) / 1121, 3);
      expect(bar.width).toBeCloseTo((956 - 768 + 1) / 1121, 3);
    } finally {
      await context.close();
    }
  });

  test('AC6.3 the request check sees an external image', async () => {
    // The check above would catch a report that loads anything from the network.
    const external = renderHtml(sampleReport()).replace(
      '</main>',
      '<img src="http://127.0.0.1:9/x.png"></main>',
    );
    const { context, requests } = await open('external.html', external);
    try {
      expect(requests.filter((url) => !url.startsWith('file:'))).toEqual([
        'http://127.0.0.1:9/x.png',
      ]);
    } finally {
      await context.close();
    }
  });
});
