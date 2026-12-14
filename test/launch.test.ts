import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { engineOf, launchBrowser, toLaunchError } from '../src/browser.js';
import { EnvironmentError, UsageError } from '../src/errors.js';
import { buildToTemp } from './support/build.js';

let build: { dir: string; remove: () => void };
let emptyBrowsers: string;
beforeAll(() => {
  build = buildToTemp();
  emptyBrowsers = mkdtempSync(join(tmpdir(), 'layoutsweep-no-browsers-'));
});
afterAll(() => {
  build.remove();
  rmSync(emptyBrowsers, { recursive: true, force: true });
});

/** Launches a browser in a fresh Node process whose Playwright has no browsers installed. */
function launchWithoutBrowsers(name: string): unknown {
  const browserModule = pathToFileURL(join(build.dir, 'browser.js')).href;
  const script = `
    import { launchBrowser } from ${JSON.stringify(browserModule)};
    try {
      const browser = await launchBrowser(${JSON.stringify(name)});
      await browser.close();
      console.log(JSON.stringify({ launched: true }));
    } catch (error) {
      console.log(JSON.stringify({ name: error.name, exitCode: error.exitCode, message: error.message }));
    }`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: emptyBrowsers },
    encoding: 'utf8',
  });
  return JSON.parse(out);
}

test('AC8.1 selects browsers and reports a missing one with the install command', async () => {
  for (const name of ['chromium', 'firefox', 'webkit'] as const) {
    const browser = await launchBrowser(name);
    try {
      expect(browser.browserType().name()).toBe(name);
      const page = await browser.newPage();
      expect(await engineOf(page)).toBe(name);
    } finally {
      await browser.close();
    }
    expect(launchWithoutBrowsers(name)).toEqual({
      name: 'EnvironmentError',
      exitCode: 3,
      message: `${name} isn't installed. Install it with: npx playwright install ${name}`,
    });
  }

  await expect(launchBrowser('firefox', 'chrome')).rejects.toThrow(UsageError);

  // A branded Chromium either launches or names its own install command.
  try {
    const chrome = await launchBrowser('chromium', 'chrome');
    await chrome.close();
  } catch (error) {
    expect(error).toBeInstanceOf(EnvironmentError);
    expect((error as Error).message).toBe(
      "chrome isn't installed. Install it with: npx playwright install chrome",
    );
  }
  // Playwright's own message for a missing channel, as Playwright 1.66 words it.
  const missingEdge = new Error(
    "browserType.launch: Chromium distribution 'msedge' is not found at /opt/microsoft/msedge/msedge\n" +
      'Run "npx playwright install msedge"',
  );
  expect(toLaunchError(missingEdge, 'chromium', 'msedge')).toMatchObject({
    exitCode: 3,
    message: "msedge isn't installed. Install it with: npx playwright install msedge",
  });
  const other = new Error('something else');
  expect(toLaunchError(other, 'chromium')).toBe(other);
});
