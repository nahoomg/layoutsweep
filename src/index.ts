import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Page } from 'playwright';
import { engineOf, launchBrowser, resize, toUrl } from './browser.js';
import { CulpritSession } from './culprit.js';
import { EnvironmentError, UsageError } from './errors.js';
import {
  type Culprits,
  culpritsSkipped,
  DEFAULTS,
  ELEMENT_LIMIT,
  numberShots,
  type PageOptions,
  type Recollect,
  type RunOptions,
  runCollector,
  sweepLoadedPage,
  sweepTarget,
} from './sweep.js';
import type {
  BrowserName,
  CollectArgs,
  Failure,
  PageResult,
  SweepOptions,
  SweepUrlOptions,
} from './types.js';

export { EnvironmentError, InternalError, LayoutsweepError, UsageError } from './errors.js';
export type {
  BrowserName,
  Culprit,
  CulpritResult,
  DiffStatus,
  Failure,
  FailureType,
  PageResult,
  Range,
  SweepOptions,
  SweepUrlOptions,
} from './types.js';

/** A whole-number option of at least `least`, or its default. */
function count(name: string, value: number | undefined, fallback: number, least: number): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < least) {
    throw new UsageError(`${name} must be a whole number of at least ${least}, not ${value}`);
  }
  return value;
}

/** The options of one page with their defaults (SPEC §4.2). */
function pageOptions(options: SweepOptions, height: number): PageOptions {
  const min = count('min', options.min, DEFAULTS.min, 1);
  const max = count('max', options.max, DEFAULTS.max, 1);
  if (min > max) throw new UsageError(`min (${min}) must not be more than max (${max})`);
  return {
    min,
    max,
    step: count('step', options.step, DEFAULTS.step, 1),
    height: count('height', options.height, height, 1),
    ignore: options.ignore ?? [],
    culprits: options.culprits ?? true,
  };
}

/** Writes the screenshots into `dir` as `NN-<type>.png` and points each failure at its file. */
function saveShots(result: PageResult, shots: Map<Failure, Buffer>, dir: string): void {
  const numbered = numberShots([result], shots);
  try {
    mkdirSync(dir, { recursive: true });
    for (const shot of numbered) writeFileSync(join(dir, basename(shot.path)), shot.png);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new EnvironmentError(`couldn't write the screenshots into ${dir}: ${reason}`, {
      cause: error,
    });
  }
  for (const failure of result.failures) {
    if (failure.screenshot !== null) failure.screenshot = join(dir, basename(failure.screenshot));
  }
}

/**
 * Launches a browser, loads the page, sweeps it and closes the browser (SPEC §4.2). Each failure
 * is confirmed on a fresh load. `url` is an http(s) URL or a local file path.
 *
 * Throws `EnvironmentError` when the browser isn't installed or the page doesn't load, and
 * `UsageError` for invalid options.
 */
export async function sweepUrl(url: string, options: SweepUrlOptions = {}): Promise<PageResult> {
  const browser: BrowserName = options.browser ?? 'chromium';
  if (browser !== 'chromium' && browser !== 'firefox' && browser !== 'webkit') {
    throw new UsageError(`browser must be chromium, firefox or webkit, not ${String(browser)}`);
  }
  const run: RunOptions = {
    ...pageOptions(options, DEFAULTS.height),
    browser,
    load: {
      wait: options.wait ?? DEFAULTS.wait,
      settle: count('settle', options.settle, DEFAULTS.settle, 0),
      timeout: count('timeout', options.timeout, DEFAULTS.timeout, 1),
    },
    cookies: options.cookies ?? {},
    headers: options.headers ?? {},
    concurrency: 1,
  };
  if (options.channel !== undefined) run.channel = options.channel;
  const target = toUrl(url);
  const launched = await launchBrowser(browser, run.channel);
  try {
    const shots = options.screenshotsDir === undefined ? undefined : new Map<Failure, Buffer>();
    const result = await sweepTarget(launched, target, run, shots);
    if (result.error !== null) throw new EnvironmentError(result.error);
    if (shots !== undefined && options.screenshotsDir !== undefined) {
      saveShots(result, shots, options.screenshotsDir);
    }
    return result;
  } finally {
    await launched.close();
  }
}

/**
 * Sweeps a page the caller has already set up, such as one inside a Playwright test (SPEC §4.2,
 * AC6.7). It never navigates: it confirms each failure by resizing to `max` and back instead of
 * reloading, and it leaves the viewport at its original size. The height defaults to the page's
 * current viewport height. In Chromium it finds culprits through a CDP session that it attaches
 * to the loaded page and detaches at the end.
 */
export async function sweepPage(page: Page, options: SweepOptions = {}): Promise<PageResult> {
  const viewport =
    page.viewportSize() ??
    (await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight })));
  const opts = pageOptions(options, viewport.height);
  const skipped = culpritsSkipped(opts.culprits, await engineOf(page));
  const args: CollectArgs = { ignore: opts.ignore, limit: ELEMENT_LIMIT };
  const roundTrip: Recollect = async (width) => {
    await resize(page, opts.max, opts.height);
    await resize(page, width, opts.height);
    return await runCollector(page, args);
  };
  const shots = options.screenshotsDir === undefined ? undefined : new Map<Failure, Buffer>();
  let session: CulpritSession | undefined;
  try {
    let culprits: Culprits = { skipped: skipped ?? '' };
    if (skipped === null) {
      // On a loaded page, Chromium sends every stylesheet's header when CSS is enabled.
      session = await CulpritSession.attach(page);
      culprits = { session };
    }
    const swept = await sweepLoadedPage(page, opts, roundTrip, culprits, shots);
    const result: PageResult = {
      url: page.url(),
      path: null,
      breakpoints: swept.breakpoints,
      widths_checked: swept.widthsChecked,
      warnings: swept.warnings,
      error: null,
      failures: swept.failures,
      resize_only: swept.resizeOnly,
    };
    if (shots !== undefined && options.screenshotsDir !== undefined) {
      saveShots(result, shots, options.screenshotsDir);
    }
    return result;
  } finally {
    if (!page.isClosed()) {
      await session?.detach();
      await page.setViewportSize(viewport);
    }
  }
}
