import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type Browser, firefox } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { EnvironmentError, sweepPage, sweepUrl, UsageError } from '../src/index.js';

/** A page that scrolls sideways below 450 px because of `.wide { min-width: 450px }`. */
const WIDE =
  '<!doctype html><html><head><style>body { margin: 0; } .wide { min-width: 450px; height: 20px; }</style></head>' +
  '<body><div class="wide"></div></body></html>';

const QUICK = { min: 400, max: 500, step: 50 };

describe('library', () => {
  let dir: string;
  let wide: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'layoutsweep-library-'));
    wide = join(dir, 'wide.html');
    writeFileSync(wide, WIDE);
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test('AC6.7 sweepUrl loads, sweeps and confirms a page in its own browser', async () => {
    const shots = join(dir, 'shots');
    const result = await sweepUrl(wide, { ...QUICK, settle: 0, screenshotsDir: shots });
    expect(result.url).toBe(pathToFileURL(wide).href);
    expect(result.error).toBeNull();
    expect(result.failures.map((f) => [f.id, f.ranges, f.confirmed])).toEqual([
      ['viewport-protrusion@div.wide', [[400, 449]], true],
    ]);
    expect(result.failures[0]?.culprits.find((c) => c.result === 'confirmed')).toMatchObject({
      selector: '.wide',
      property: 'min-width',
      value: '450px',
    });
    expect(readdirSync(shots)).toEqual(['01-viewport-protrusion.png']);
    expect(result.failures[0]?.screenshot).toBe(join(shots, '01-viewport-protrusion.png'));
  });

  test('sweepUrl throws when the page does not load', async () => {
    await expect(sweepUrl(join(dir, 'missing.html'), { ...QUICK, settle: 0 })).rejects.toThrow(
      EnvironmentError,
    );
  });

  test('the library rejects invalid options', async () => {
    await expect(sweepUrl(wide, { min: 500, max: 400 })).rejects.toThrow(
      new UsageError('min (500) must not be more than max (400)'),
    );
    await expect(sweepUrl(wide, { step: 0 })).rejects.toThrow(UsageError);
    await expect(sweepUrl(wide, { step: 1.5 })).rejects.toThrow(UsageError);
    await expect(sweepUrl(wide, { browser: 'opera' as unknown as 'chromium' })).rejects.toThrow(
      UsageError,
    );
  });
});

describe('sweepPage in firefox', () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await firefox.launch();
  });
  afterAll(async () => {
    await browser.close();
  });

  test('AC6.7 sweepPage works outside Chromium and says why it skips culprits', async () => {
    const context = await browser.newContext({ viewport: { width: 480, height: 600 } });
    try {
      const page = await context.newPage();
      await page.setContent(WIDE);
      const result = await sweepPage(page, QUICK);
      expect(result.failures.map((f) => [f.id, f.ranges, f.confirmed, f.culprits])).toEqual([
        ['viewport-protrusion@div.wide', [[400, 449]], true, []],
      ]);
      expect(result.warnings).toEqual([
        'culprits skipped: they need Chromium, and this run used firefox',
      ]);
      expect(page.viewportSize()).toEqual({ width: 480, height: 600 });
    } finally {
      await context.close();
    }
  });
});
