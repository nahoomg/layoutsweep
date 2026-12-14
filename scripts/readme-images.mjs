// Takes the README's failure screenshots from the demo fixture, at device scale factor 2, with the
// library's sweepPage on a page set up like a Playwright test would. Run it with
// `pnpm build && node scripts/readme-images.mjs`; it writes docs/images/<type>.png.
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { sweepPage } from '../dist/index.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'docs', 'images');
const shots = mkdtempSync(join(tmpdir(), 'layoutsweep-readme-'));
const browser = await chromium.launch();
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  await page.goto(pathToFileURL(join(root, 'fixtures', 'demo.html')).href);
  const result = await sweepPage(page, { screenshotsDir: shots });
  mkdirSync(out, { recursive: true });
  const written = [];
  for (const failure of result.failures) {
    // One image per type: the demo page clips content on both axes, and the right one reads best.
    if (failure.screenshot === null || failure.id.endsWith('#y')) continue;
    const name = `${failure.type}.png`;
    copyFileSync(failure.screenshot, join(out, name));
    written.push(name);
  }
  process.stdout.write(`wrote ${written.join(', ')} to docs/images/\n`);
} finally {
  await browser.close();
  rmSync(shots, { recursive: true, force: true });
}
