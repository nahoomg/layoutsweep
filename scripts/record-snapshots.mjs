// Records the demo fixture's snapshots for the detector tests (SPEC §9.2). Run it with
// `pnpm record-snapshots`, which builds first. Re-recording is its own `test:` commit.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser, newContext, openPage, toUrl } from '../dist/browser.js';
import { collectAt, ELEMENT_LIMIT } from '../dist/sweep.js';

// The first and last width of every failure in SPEC §12.2, the widths just outside them, and the
// reference.
const WIDTHS = [
  320, 359, 399, 400, 419, 420, 539, 540, 599, 600, 719, 720, 767, 768, 769, 796, 797, 956, 957,
  1440,
];
const HEIGHT = 900;
const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'test', 'snapshots');

const browser = await launchBrowser('chromium');
try {
  const context = await newContext(browser, { width: 1440, height: HEIGHT });
  const page = await openPage(
    context,
    toUrl(join(root, 'fixtures', 'demo.html')),
    { width: 1440, height: HEIGHT },
    { wait: 'load', settle: 500, timeout: 30 },
  );
  mkdirSync(out, { recursive: true });
  // Like a sweep: the reference at the widest width first, then the others from narrow to wide.
  for (const width of [1440, ...WIDTHS.filter((w) => w !== 1440)]) {
    const snapshot = await collectAt(page, width, HEIGHT, { ignore: [], limit: ELEMENT_LIMIT });
    writeFileSync(join(out, `demo-${width}.json`), `${JSON.stringify(snapshot, null, 2)}\n`);
  }
  process.stdout.write(`wrote ${WIDTHS.length} files to test/snapshots/\n`);
} finally {
  await browser.close();
}
