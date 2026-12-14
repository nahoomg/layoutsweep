import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));

/**
 * Builds `src/` into a new directory under `node_modules/.cache`, where `playwright` still
 * resolves, for tests that need layoutsweep in a fresh Node process. Returns the directory and a
 * function that removes it.
 */
export function buildToTemp(): { dir: string; remove: () => void } {
  const cache = join(root, 'node_modules', '.cache');
  mkdirSync(cache, { recursive: true });
  const dir = mkdtempSync(join(cache, 'layoutsweep-build-'));
  const tsc = join(root, 'node_modules', 'typescript', 'bin', 'tsc');
  execFileSync(process.execPath, [tsc, '-p', join(root, 'tsconfig.build.json'), '--outDir', dir], {
    stdio: 'pipe',
  });
  // node_modules has no package scope, so the build needs its own to load as ESM.
  writeFileSync(join(dir, 'package.json'), '{"type": "module"}\n');
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true }) };
}
