import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { main } from '../src/cli.js';
import { captureIo } from './support/io.js';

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

  test('an invalid --ignore selector exits 2', async () => {
    const io = captureIo();
    expect(
      await main(['check', empty, '--max', '400', '--min', '400', '--ignore', 'div['], io),
    ).toBe(2);
    expect(io.stdout()).toBe('');
    expect(io.stderr()).toContain('--ignore: invalid selector: div[');
  });
});
