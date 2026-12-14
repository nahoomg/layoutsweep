import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';

const dir = fileURLToPath(new URL('../golden', import.meta.url));

/**
 * Compares a report's text with `test/golden/<name>`. `UPDATE_GOLDEN=1 pnpm test` rewrites the
 * file instead (SPEC §9.1).
 */
export function expectGolden(name: string, actual: string): void {
  const path = join(dir, name);
  if (process.env.UPDATE_GOLDEN === '1') {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path, actual);
    return;
  }
  if (!existsSync(path)) {
    throw new Error(`test/golden/${name} is missing: write it with UPDATE_GOLDEN=1 pnpm test`);
  }
  expect(actual).toBe(readFileSync(path, 'utf8'));
}
