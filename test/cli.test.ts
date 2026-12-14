import { createRequire } from 'node:module';
import { describe, expect, test } from 'vitest';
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
});
