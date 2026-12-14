import { describe, expect, test } from 'vitest';
import { toUrl } from '../src/browser.js';
import { runSweep } from '../src/sweep.js';
import { brief, DEMO_FAILURES, demoPath } from './support/demo.js';
import { runOptions } from './support/options.js';

describe.each(['firefox', 'webkit'] as const)('demo fixture end to end in %s', (name) => {
  test('AC8.2 the demo fixture gives the same ranges in Firefox and WebKit', async () => {
    const run = await runSweep([toUrl(demoPath)], runOptions({ browser: name }));
    expect(run.browser.name).toBe(name);
    const page = run.pages[0];
    expect(page?.error).toBeNull();
    expect(page?.breakpoints).toEqual([768, 769]);
    expect(brief(page?.failures ?? [])).toEqual(
      DEMO_FAILURES.map(([id, ranges]) => [id, ranges, true]),
    );
    expect(page?.resize_only).toEqual([]);
  }, 120_000);
});
