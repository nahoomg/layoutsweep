import { DEFAULTS, type RunOptions } from '../../src/sweep.js';

/** The run options of `check` with every default of SPEC §4.1, and any overrides. */
export function runOptions(overrides: Partial<RunOptions> = {}): RunOptions {
  return {
    min: DEFAULTS.min,
    max: DEFAULTS.max,
    step: DEFAULTS.step,
    height: DEFAULTS.height,
    ignore: [],
    culprits: true,
    browser: 'chromium',
    load: { wait: DEFAULTS.wait, settle: DEFAULTS.settle, timeout: DEFAULTS.timeout },
    cookies: {},
    headers: {},
    concurrency: DEFAULTS.concurrency,
    ...overrides,
  };
}
