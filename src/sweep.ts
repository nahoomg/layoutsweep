import type { Page } from 'playwright';
import { resize } from './browser.js';
import { collect } from './collect.js';
import type { CollectArgs, Snapshot } from './types.js';

/** The most elements the collector records (AC1.6). */
export const ELEMENT_LIMIT = 20_000;

/** Resizes the page, waits two animation frames, and collects (SPEC §6.1 step 5). */
export async function collectAt(
  page: Page,
  width: number,
  height: number,
  args: CollectArgs,
): Promise<Snapshot> {
  await resize(page, width, height);
  return await page.evaluate(collect, args);
}

/**
 * Collects each width at most once per page load (AC1.5). The sweep's sampling, bisection and
 * small-range scan all go through one sampler; culprit checks and confirmation collect on their own.
 */
export class Sampler {
  readonly #page: Page;
  readonly #height: number;
  readonly #args: CollectArgs;
  readonly #cache = new Map<number, Snapshot>();
  #renders = 0;

  constructor(page: Page, height: number, args: CollectArgs) {
    this.#page = page;
    this.#height = height;
    this.#args = args;
  }

  /** The snapshot at a width, collected on first use. */
  async at(width: number): Promise<Snapshot> {
    const cached = this.#cache.get(width);
    if (cached !== undefined) return cached;
    const snapshot = await collectAt(this.#page, width, this.#height, this.#args);
    this.#renders++;
    this.#cache.set(width, snapshot);
    return snapshot;
  }

  /** How many widths were collected. */
  get renders(): number {
    return this.#renders;
  }
}
