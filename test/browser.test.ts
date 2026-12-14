import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  cookiesFor,
  type LoadOptions,
  launchBrowser,
  loadPage,
  newContext,
  openPage,
  toUrl,
} from '../src/browser.js';
import { EnvironmentError, UsageError } from '../src/errors.js';
import { collectAt, Sampler } from '../src/sweep.js';
import { serve, type TestServer } from './support/server.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const fixture = join(root, 'fixtures', 'demo.html');
const fast: LoadOptions = { wait: 'load', settle: 0, timeout: 30 };
const size = { width: 1440, height: 900 };

/** A page whose earliest script records what it sees before anything else runs. */
const EARLY = `<!doctype html><html><head>
<style>
  @keyframes spin { from { rotate: 0deg } to { rotate: 360deg } }
  html { animation: spin 5s infinite; transition: color 3s; scroll-behavior: smooth; }
</style>
<script>
  const s = getComputedStyle(document.documentElement);
  window.first = {
    animationDuration: s.animationDuration,
    transitionDuration: s.transitionDuration,
    scrollBehavior: s.scrollBehavior,
    reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
    height: innerHeight,
  };
</script>
</head><body><p>early</p></body></html>`;

describe.each(['chromium', 'firefox', 'webkit'] as const)('%s page setup', (name) => {
  let browser: Browser;
  let server: TestServer;
  beforeAll(async () => {
    browser = await launchBrowser(name);
    server = await serve({ '/early': EARLY });
  });
  afterAll(async () => {
    await browser.close();
    await server.close();
  });

  test('AC1.2 animations are off before page scripts run', async () => {
    const context = await newContext(browser, size);
    try {
      const page = await openPage(context, `${server.origin}/early`, size, fast);
      expect(await page.evaluate(() => (window as unknown as { first: unknown }).first)).toEqual({
        animationDuration: '0s',
        transitionDuration: '0s',
        scrollBehavior: 'auto',
        reducedMotion: true,
        height: 900,
      });
    } finally {
      await context.close();
    }
  });
});

describe('chromium loading', () => {
  let browser: Browser;
  let server: TestServer;
  beforeAll(async () => {
    browser = await launchBrowser('chromium');
    server = await serve({
      '/': '<!doctype html><title>served</title><p>hello</p>',
      '/echo': (req, res) => {
        const seen = { header: req.headers['x-team'] ?? null, cookie: req.headers.cookie ?? null };
        res
          .writeHead(200, { 'content-type': 'text/html' })
          .end(`<!doctype html><script>window.seen = ${JSON.stringify(seen)}</script>`);
      },
      '/late': `<!doctype html><body><script>
        setTimeout(() => { const d = document.createElement('div'); d.id = 'late';
          d.textContent = 'here'; document.body.append(d); }, 300);
      </script></body>`,
      '/hang': () => {
        // Never answers, so the load times out.
      },
      '/frames': `<!doctype html><body style="margin:0"><div id="box" style="height:10px;width:10px"></div>
        <script>
          addEventListener('resize', () => requestAnimationFrame(() => requestAnimationFrame(() => {
            document.getElementById('box').style.width = innerWidth / 2 + 'px';
          })));
        </script></body>`,
    });
  });
  afterAll(async () => {
    await browser.close();
    await server.close();
  });

  test('AC1.1 loads http and file URLs, and a 404 exits 3', async () => {
    expect(toUrl('https://example.com/a?b=1')).toBe('https://example.com/a?b=1');
    expect(toUrl(fixture)).toBe(`file://${fixture}`);
    expect(toUrl('fixtures/demo.html')).toBe(`file://${join(process.cwd(), 'fixtures/demo.html')}`);
    expect(() => toUrl('ftp://example.com/')).toThrow(UsageError);

    const context = await newContext(browser, size);
    try {
      const fromFile = await openPage(context, toUrl(fixture), size, fast);
      expect(await fromFile.title()).toBe('layoutsweep fixture');
      const fromHttp = await openPage(context, `${server.origin}/`, size, fast);
      expect(await fromHttp.title()).toBe('served');

      const page = await context.newPage();
      const missing = loadPage(page, `${server.origin}/missing`, fast);
      await expect(missing).rejects.toThrow(EnvironmentError);
      await expect(missing).rejects.toMatchObject({
        exitCode: 3,
        message: `couldn't load ${server.origin}/missing: HTTP 404`,
      });
      await expect(loadPage(page, 'http://127.0.0.1:9/', fast)).rejects.toMatchObject({
        exitCode: 3,
        message: expect.stringMatching(/^couldn't load http:\/\/127\.0\.0\.1:9\/: net::ERR_/),
      });
      await expect(
        loadPage(page, `${server.origin}/hang`, { ...fast, timeout: 1 }),
      ).rejects.toMatchObject({ exitCode: 3, message: expect.stringContaining('Timeout 1000ms') });
      await expect(
        loadPage(page, toUrl(join(root, 'fixtures', 'nothing-here.html')), fast),
      ).rejects.toMatchObject({ exitCode: 3 });
    } finally {
      await context.close();
    }
  });

  test('AC1.2 headers, cookies, --wait and --settle apply to the page', async () => {
    const context = await newContext(browser, {
      ...size,
      headers: { 'X-Team': 'layout' },
      cookies: { session: 'abc' },
      urls: [`${server.origin}/echo`, toUrl(fixture)],
    });
    try {
      const page = await openPage(context, `${server.origin}/echo`, size, fast);
      expect(await page.evaluate(() => (window as unknown as { seen: unknown }).seen)).toEqual({
        header: 'layout',
        cookie: 'session=abc',
      });

      const started = performance.now();
      const late = await openPage(context, `${server.origin}/late`, size, {
        wait: '#late',
        settle: 200,
        timeout: 30,
      });
      expect(await late.locator('#late').textContent()).toBe('here');
      expect(performance.now() - started).toBeGreaterThanOrEqual(500);

      const never = await context.newPage();
      await expect(
        loadPage(never, `${server.origin}/`, { wait: '#never', settle: 0, timeout: 1 }),
      ).rejects.toMatchObject({ exitCode: 3, message: expect.stringContaining('#never') });
      await expect(
        loadPage(never, `${server.origin}/`, { wait: 'div[', settle: 0, timeout: 1 }),
      ).rejects.toThrow(UsageError);
    } finally {
      await context.close();
    }
    expect(
      cookiesFor(['https://a.test/x', 'https://a.test/y', 'file:///tmp/p.html'], { k: 'v' }),
    ).toEqual([{ name: 'k', value: 'v', url: 'https://a.test/' }]);
  });

  test('AC1.5 waits two frames and collects each width once', async () => {
    const context = await newContext(browser, size);
    try {
      const page = await openPage(context, `${server.origin}/frames`, size, fast);
      // The page changes the layout two frames after each resize; the collector must see it.
      const at600 = await collectAt(page, 600, 900, { ignore: [], limit: 100 });
      expect(at600.vw).toBe(600);
      expect(at600.els.find((e) => e.sel === 'div#box')?.w).toBe(300);

      const sampler = new Sampler(page, 900, { ignore: [], limit: 100 });
      const first = await sampler.at(700);
      expect(first.els.find((e) => e.sel === 'div#box')?.w).toBe(350);
      expect(await sampler.at(700)).toBe(first);
      expect(sampler.renders).toBe(1);
      await sampler.at(800);
      await sampler.at(700);
      expect(sampler.renders).toBe(2);
    } finally {
      await context.close();
    }
  });
});
