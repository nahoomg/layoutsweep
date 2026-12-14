import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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

/**
 * Lays out layoutsweep as the GitHub Action runs it, in a new directory under
 * `node_modules/.cache`: `dist/` built from `src/`, `package.json` and `action/`. Returns the
 * directory and a function that removes it.
 */
export function buildActionToTemp(): { dir: string; remove: () => void } {
  const cache = join(root, 'node_modules', '.cache');
  mkdirSync(cache, { recursive: true });
  const dir = mkdtempSync(join(cache, 'layoutsweep-action-'));
  const tsc = join(root, 'node_modules', 'typescript', 'bin', 'tsc');
  const outDir = join(dir, 'dist');
  execFileSync(
    process.execPath,
    [tsc, '-p', join(root, 'tsconfig.build.json'), '--outDir', outDir],
    {
      stdio: 'pipe',
    },
  );
  copyFileSync(join(root, 'package.json'), join(dir, 'package.json'));
  cpSync(join(root, 'action'), join(dir, 'action'), { recursive: true });
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true }) };
}
