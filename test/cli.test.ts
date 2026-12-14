import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { exitCode, type FailOn, main } from '../src/cli.js';
import type { PageResult } from '../src/types.js';
import { captureIo } from './support/io.js';
import { failure } from './support/report.js';
import { css, serve } from './support/server.js';

const require = createRequire(import.meta.url);
const ownVersion = (require('../package.json') as { version: string }).version;
const playwrightVersion = (require('playwright/package.json') as { version: string }).version;

describe('cli', () => {
  test('version prints the version and the Playwright version', async () => {
    const io = captureIo();
    expect(await main(['version'], io)).toBe(0);
    expect(io.stdout()).toBe(`layoutsweep ${ownVersion} (playwright ${playwrightVersion})\n`);
    expect(io.stderr()).toBe('');
  });

  test('an unknown command exits 2', async () => {
    const io = captureIo();
    expect(await main(['frobnicate'], io)).toBe(2);
    expect(io.stdout()).toBe('');
    expect(io.stderr()).toContain('unknown command: frobnicate');
    expect(io.stderr()).toContain('Usage:');
  });

  test('a missing command exits 2', async () => {
    const io = captureIo();
    expect(await main([], io)).toBe(2);
    expect(io.stderr()).toContain('missing command');
  });

  test('check needs a URL and valid options, and never echoes cookie or header values', async () => {
    const cases: [string[], string][] = [
      [['check'], 'check needs at least one URL'],
      [
        ['check', 'a.html', '--min', '500', '--max', '400'],
        '--min (500) must not be more than --max (400)',
      ],
      [['check', 'a.html', '--step', '0'], '--step must be at least 1'],
      [['check', 'a.html', '--settle', 'soon'], '--settle must be a whole number, not soon'],
      [
        ['check', 'a.html', '--browser', 'opera'],
        '--browser must be chromium, firefox or webkit, not opera',
      ],
      [
        ['check', 'a.html', '--fail-on', 'new'],
        '--fail-on must be failure or never for check, not new',
      ],
      [['check', 'a.html', '--frobnicate'], "Unknown option '--frobnicate'"],
      [['check', 'ftp://example.com/'], 'ftp:'],
      [['check', 'a.html', '--cookie', 's3cret-cookie'], '--cookie needs NAME=VALUE'],
      [['check', 'a.html', '--header', 'Token s3cret-header'], '--header needs "NAME: VALUE"'],
      [
        ['check', 'a.html', '--write', 'pdf=report.pdf'],
        '--write needs json=PATH, html=DIR or markdown=PATH, not pdf=report.pdf',
      ],
      [['check', 'a.html', '--write', 'json='], '--write needs json=PATH'],
      [['check', 'a.html', '--write', 'html'], '--write needs json=PATH'],
    ];
    for (const [args, message] of cases) {
      const io = captureIo();
      expect(await main(args, io), args.join(' ')).toBe(2);
      expect(io.stdout()).toBe('');
      expect(io.stderr()).toContain(message);
      expect(io.stderr()).not.toContain('s3cret');
    }
  });
});

/** A page result with these confirmed and resize-only failures, or a load error. */
function page(confirmed: number, resizeOnly: number, error: string | null = null): PageResult {
  const one = (i: number, ok: boolean) =>
    failure('wrapping', [`ul > li:nth-of-type(${i + 1})`], [[320, 400]], 'rows 3+1', {
      confirmed: ok,
    });
  return {
    url: 'https://shop.example/',
    path: null,
    breakpoints: [],
    widths_checked: error === null ? 73 : 0,
    warnings: [],
    error,
    failures: Array.from({ length: confirmed }, (_, i) => one(i, true)),
    resize_only: Array.from({ length: resizeOnly }, (_, i) => one(i, false)),
  };
}

describe('exit codes', () => {
  test('AC6.5 exit codes', () => {
    const cases: [string, PageResult[], FailOn, number][] = [
      ['a confirmed failure', [page(1, 0)], 'failure', 1],
      ['a confirmed failure, never', [page(1, 0)], 'never', 0],
      ['a confirmed failure on the second page', [page(0, 0), page(2, 0)], 'failure', 1],
      ['only resize-only failures', [page(0, 2)], 'failure', 0],
      ['no failures', [page(0, 0)], 'failure', 0],
      ['no pages', [], 'failure', 0],
      ['a page that failed to load', [page(0, 0, 'HTTP 404')], 'never', 3],
      [
        'a page that failed to load, and a failure',
        [page(1, 0), page(0, 0, 'HTTP 404')],
        'failure',
        3,
      ],
    ];
    for (const [name, pages, failOn, code] of cases)
      expect(exitCode(pages, failOn), name).toBe(code);
  });

  test('AC6.5 an internal error exits 4', async () => {
    const io = captureIo();
    io.out = () => {
      throw new Error('the terminal went away');
    };
    expect(await main(['version'], io)).toBe(4);
    expect(io.stderr()).toMatch(/^layoutsweep: internal error: Error: the terminal went away/);
  });
});

describe('cli check in chromium', () => {
  let dir: string;
  let empty: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'layoutsweep-cli-'));
    empty = join(dir, 'empty.html');
    writeFileSync(empty, '<!doctype html><html><body><p>Nothing to see.</p></body></html>');
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test('a page that fails to load exits 3, and the other pages are still swept', async () => {
    const io = captureIo();
    const missing = join(dir, 'missing.html');
    const args = [
      'check',
      missing,
      empty,
      '--min',
      '400',
      '--max',
      '500',
      '--step',
      '50',
      '--settle',
      '0',
    ];
    expect(await main(args, io)).toBe(3);
    const out = io.stdout().split('\n');
    expect(out[0]).toBe(pathToFileURL(missing).href);
    expect(out[1]).toMatch(/^ {2}error: couldn't load /);
    expect(out[3]).toMatch(/^file:\/\/\S+\/empty\.html \((\d+) widths checked, 400–500 px\)$/);
    const widths = /\((\d+) widths checked/.exec(out[3] ?? '')?.[1];
    expect(out[4]).toBe(`  no layout failure found at ${widths} widths`);
    expect(out[6]).toMatch(
      /^0 layout failures on 2 pages, 1 page not loaded \(chromium [\d.]+, [\d.]+ s\)$/,
    );
    expect(io.stderr()).toMatch(/^layoutsweep: couldn't load /);
  });

  /** A page that scrolls sideways below 450 px because of `.wide { min-width: 450px }`. */
  function widePage(): string {
    const path = join(dir, 'wide.html');
    writeFileSync(
      path,
      '<!doctype html><html><head><style>body { margin: 0; } .wide { min-width: 450px; height: 20px; }</style></head>' +
        '<body><div class="wide"></div></body></html>',
    );
    return path;
  }
  const quick = ['--min', '400', '--max', '500', '--step', '50', '--settle', '0'];

  test('AC6.5 --fail-on decides whether a confirmed failure exits 1', async () => {
    const wide = widePage();
    const failing = captureIo();
    expect(await main(['check', wide, ...quick], failing)).toBe(1);
    expect(failing.stdout()).toContain(
      '  400–449  Sideways scroll  div.wide: right edge at 450 px',
    );
    const never = captureIo();
    expect(await main(['check', wide, ...quick, '--fail-on', 'never'], never)).toBe(0);
    expect(never.stdout().split('\n').slice(0, -2)).toEqual(
      failing.stdout().split('\n').slice(0, -2),
    );
  });

  test('AC6.2 --json prints the JSON report and nothing else', async () => {
    const io = captureIo();
    expect(await main(['check', widePage(), ...quick, '--json', '--fail-on', 'never'], io)).toBe(0);
    expect(io.stderr()).toBe('');
    const report = JSON.parse(io.stdout());
    expect(report.schema).toBe(1);
    expect(report.tool).toEqual({ name: 'layoutsweep', version: ownVersion });
    expect(report.options).toEqual({ min: 400, max: 500, step: 50, height: 900 });
    expect(report.verdict).toBe('failures');
    expect(report.counts).toEqual({ pages: 1, failures: 1, resize_only: 0 });
    expect(report.pages[0].failures[0].id).toBe('viewport-protrusion@div.wide');
    expect(report.pages[0].failures[0].ranges).toEqual([[400, 449]]);
    expect(report.pages[0].failures[0].screenshot).toBeNull();
  });

  test('colour is on for a terminal, and off with --no-color or NO_COLOR', async () => {
    const wide = widePage();
    const tty = captureIo({}, true);
    await main(['check', wide, ...quick], tty);
    expect(tty.stdout()).toContain('\x1b[31mSideways scroll\x1b[39m');
    const flag = captureIo({}, true);
    await main(['check', wide, ...quick, '--no-color'], flag);
    expect(flag.stdout()).not.toContain('\x1b[');
    const env = captureIo({ NO_COLOR: '1' }, true);
    await main(['check', wide, ...quick], env);
    expect(env.stdout()).not.toContain('\x1b[');
    const pipe = captureIo();
    await main(['check', wide, ...quick], pipe);
    expect(pipe.stdout()).not.toContain('\x1b[');
  });

  test('cookie and header values are redacted everywhere', async () => {
    const cookie = 's3cretcookie42';
    const token = 's3crettoken42';
    const seen: string[] = [];
    // The page puts the cookie in a class and a stylesheet URL, and the token in an ID.
    const server = await serve({
      '/': (req, res) => {
        const sent = /session=([^;]+)/.exec(req.headers.cookie ?? '')?.[1] ?? 'none';
        const auth = String(req.headers['x-preview-token'] ?? 'none')
          .split(' ')
          .pop();
        seen.push(`${sent} ${auth}`);
        res
          .writeHead(200, { 'content-type': 'text/html' })
          .end(
            `<!doctype html><html><head><link rel="stylesheet" href="/style.css?session=${sent}"></head>` +
              `<body><div class="box ${sent}"><div id="${auth}" class="wide"></div></div></body></html>`,
          );
      },
      '/style.css': css('body { margin: 0; } .wide { min-width: 450px; height: 20px; }'),
    });
    try {
      const out = join(dir, 'secret');
      const args = [
        'check',
        `${server.origin}/`,
        ...quick,
        '--cookie',
        `session=${cookie}`,
        '--header',
        `X-Preview-Token: Bearer ${token}`,
        '--write',
        `json=${join(out, 'r.json')}`,
        '--write',
        `markdown=${join(out, 'r.md')}`,
        '--write',
        `html=${join(out, 'html')}`,
        '-v',
      ];
      const text = captureIo();
      expect(await main(args, text)).toBe(1);
      const json = captureIo();
      expect(await main([...args, '--json'], json)).toBe(1);
      // The page really got both values, so they were there to leak.
      expect(seen).toContain(`${cookie} ${token}`);
      const outputs = {
        stdout: text.stdout(),
        stderr: text.stderr(),
        'stdout --json': json.stdout(),
        'stderr --json': json.stderr(),
        'r.json': readFileSync(join(out, 'r.json'), 'utf8'),
        'r.md': readFileSync(join(out, 'r.md'), 'utf8'),
        'index.html': readFileSync(join(out, 'html', 'index.html'), 'utf8'),
        'file names': readdirSync(join(out, 'html', 'shots')).join(' '),
      };
      for (const [name, output] of Object.entries(outputs)) {
        expect(output, name).not.toContain('s3cret');
      }
      expect(text.stderr()).toContain('cookies: session=[redacted]\n');
      expect(text.stderr()).toContain('headers: X-Preview-Token: [redacted]\n');
      const report = JSON.parse(outputs['r.json']);
      const wide = report.pages[0].failures[0];
      expect(wide.elements).toEqual(['div#[redacted]']);
      expect(wide.culprits[0].source).toBe(`${server.origin}/style.css?session=[redacted]`);
    } finally {
      await server.close();
    }
  });

  test('an invalid --ignore selector exits 2', async () => {
    const io = captureIo();
    expect(
      await main(['check', empty, '--max', '400', '--min', '400', '--ignore', 'div['], io),
    ).toBe(2);
    expect(io.stdout()).toBe('');
    expect(io.stderr()).toContain('--ignore: invalid selector: div[');
  });
});
