import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import {
  type Browser,
  type BrowserContext,
  type BrowserType,
  chromium,
  firefox,
  type Page,
  webkit,
} from 'playwright';
import { EnvironmentError, UsageError } from './errors.js';
import type { BrowserName } from './types.js';

const BROWSER_TYPES: Record<BrowserName, BrowserType> = { chromium, firefox, webkit };

/** The stylesheet that turns animations and smooth scrolling off (SPEC §6.1). */
export const NO_ANIMATION_CSS =
  '*, *::before, *::after { animation-delay: 0s !important; animation-duration: 0s !important; ' +
  'animation-iteration-count: 1 !important; transition-delay: 0s !important; ' +
  'transition-duration: 0s !important; caret-color: transparent !important; ' +
  'scroll-behavior: auto !important; }';

/** Adopts the stylesheet into each document before any page script runs. */
const NO_ANIMATION_SCRIPT = `(() => {
  const s = new CSSStyleSheet();
  s.replaceSync(${JSON.stringify(NO_ANIMATION_CSS)});
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, s];
})();`;

/** How a page is loaded (SPEC §4.1, §6.1). */
export interface LoadOptions {
  /** `load`, `networkidle`, or a selector that must become visible. */
  wait: string;
  /** Milliseconds to wait after loading and fonts. */
  settle: number;
  /** Seconds before loading gives up. */
  timeout: number;
}

/** How a browser context is set up (SPEC §6.1). */
export interface ContextOptions {
  width: number;
  height: number;
  headers?: Record<string, string>;
  cookies?: Record<string, string>;
  /** The targets whose hosts get the cookies. */
  urls?: string[];
}

/** Launches a browser once per run. A missing browser becomes exit 3 with the install command. */
export async function launchBrowser(name: BrowserName, channel?: string): Promise<Browser> {
  if (channel !== undefined && name !== 'chromium') {
    throw new UsageError(`--channel works only with --browser chromium, not ${name}`);
  }
  try {
    return await BROWSER_TYPES[name].launch(channel === undefined ? {} : { channel });
  } catch (error) {
    throw toLaunchError(error, name, channel);
  }
}

/** Turns Playwright's "not installed" launch errors into an EnvironmentError (AC8.1). */
export function toLaunchError(error: unknown, name: BrowserName, channel?: string): unknown {
  const message = error instanceof Error ? error.message : String(error);
  const target = channel ?? name;
  const distribution = /distribution '([^']+)' is not found/i.exec(message)?.[1];
  if (distribution !== undefined || /executable doesn't exist/i.test(message)) {
    const missing = distribution ?? target;
    return new EnvironmentError(
      `${missing} isn't installed. Install it with: npx playwright install ${missing}`,
      { cause: error },
    );
  }
  if (/missing dependencies/i.test(message)) {
    return new EnvironmentError(
      `${target} can't start: this system lacks the libraries it needs. ` +
        `Install them with: npx playwright install-deps ${name}`,
      { cause: error },
    );
  }
  return error;
}

/**
 * The engine behind a page. A persistent context has no browser object, so the user agent
 * decides there.
 */
export async function engineOf(page: Page): Promise<BrowserName> {
  const name = page.context().browser()?.browserType().name();
  if (name === 'chromium' || name === 'firefox' || name === 'webkit') return name;
  const agent = await page.evaluate(() => navigator.userAgent);
  if (agent.includes('Firefox/')) return 'firefox';
  return agent.includes('Chrome/') || agent.includes('Chromium/') ? 'chromium' : 'webkit';
}

/**
 * Turns a target into a URL (AC1.1): http(s) and file URLs stay as they are, and anything else is
 * a local path, resolved from the working directory.
 */
export function toUrl(target: string): string {
  const scheme = /^([a-z][a-z0-9+.-]+):/i.exec(target)?.[1]?.toLowerCase();
  if (scheme === undefined) return pathToFileURL(resolve(target)).href;
  if (scheme === 'http' || scheme === 'https' || scheme === 'file') {
    const url = URL.parse(target);
    if (url === null) throw new UsageError(`${target} isn't a valid URL`);
    return url.href;
  }
  throw new UsageError(`${target}: only http(s) URLs and local files can be swept`);
}

/** Creates a context with the viewport, reduced motion, headers, cookies and no animations. */
export async function newContext(
  browser: Browser,
  options: ContextOptions,
): Promise<BrowserContext> {
  const context = await browser.newContext({
    viewport: { width: options.width, height: options.height },
    reducedMotion: 'reduce',
    ...(options.headers === undefined ? {} : { extraHTTPHeaders: options.headers }),
  });
  try {
    await context.addInitScript({ content: NO_ANIMATION_SCRIPT });
    const cookies = cookiesFor(options.urls ?? [], options.cookies ?? {});
    if (cookies.length > 0) await context.addCookies(cookies);
    return context;
  } catch (error) {
    await context.close();
    throw error;
  }
}

/** One cookie per name for each http(s) target's origin. File URLs have no host. */
export function cookiesFor(
  urls: readonly string[],
  cookies: Record<string, string>,
): { name: string; value: string; url: string }[] {
  const origins = new Set<string>();
  for (const url of urls) {
    const parsed = URL.parse(url);
    if (parsed !== null && (parsed.protocol === 'http:' || parsed.protocol === 'https:')) {
      origins.add(`${parsed.origin}/`);
    }
  }
  return [...origins].flatMap((url) =>
    Object.entries(cookies).map(([name, value]) => ({ name, value, url })),
  );
}

/**
 * Opens a new page at a viewport width and loads a URL in it (SPEC §6.1). `beforeLoad` runs after
 * the page exists and before it navigates, for CDP domains that must be enabled first.
 */
export async function openPage(
  context: BrowserContext,
  url: string,
  size: { width: number; height: number },
  load: LoadOptions,
  beforeLoad?: (page: Page) => Promise<void>,
): Promise<Page> {
  const page = await context.newPage();
  try {
    await page.setViewportSize(size);
    if (beforeLoad !== undefined) await beforeLoad(page);
    await loadPage(page, url, load);
    return page;
  } catch (error) {
    await page.close();
    throw error;
  }
}

/** Loads a URL: the wait condition, then fonts, then the settle time (SPEC §6.1). */
export async function loadPage(page: Page, url: string, load: LoadOptions): Promise<void> {
  const timeout = load.timeout * 1000;
  const waitUntil = load.wait === 'networkidle' ? 'networkidle' : 'load';
  let status: number | undefined;
  try {
    const response = await page.goto(url, { waitUntil, timeout });
    status = response?.status();
  } catch (error) {
    throw new EnvironmentError(`couldn't load ${url}: ${firstLine(error)}`, { cause: error });
  }
  if (status !== undefined && status >= 400) {
    throw new EnvironmentError(`couldn't load ${url}: HTTP ${status}`);
  }
  if (load.wait !== 'load' && load.wait !== 'networkidle') {
    try {
      await page.locator(load.wait).first().waitFor({ state: 'visible', timeout });
    } catch (error) {
      if (error instanceof Error && /while parsing|unexpected token/i.test(error.message)) {
        throw new UsageError(`--wait: ${load.wait} isn't a valid selector`, { cause: error });
      }
      throw new EnvironmentError(
        `couldn't load ${url}: ${load.wait} wasn't visible after ${load.timeout} s`,
        { cause: error },
      );
    }
  }
  // A font that never settles shouldn't hang the run: fonts get at most the load timeout.
  await page.evaluate(async (ms) => {
    await Promise.race([document.fonts.ready, new Promise((resolve) => setTimeout(resolve, ms))]);
  }, timeout);
  if (load.settle > 0) await delay(load.settle);
}

/** Resizes the viewport, then waits two animation frames before anything is measured (AC1.5). */
export async function resize(page: Page, width: number, height: number): Promise<void> {
  await page.setViewportSize({ width, height });
  await nextFrames(page);
}

/** Waits two animation frames in the page. */
export async function nextFrames(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

/** The first line of an error's message, for one-line messages. */
export function firstLine(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const line = message.split('\n')[0] ?? message;
  return line.replace(/^page\.goto: /, '');
}
