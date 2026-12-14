import { describe, expect, test } from 'vitest';
import { sampledWidths } from '../src/breakpoints.js';
import { exactRanges, middle, smallRanges, subtractRanges } from '../src/ranges.js';
import type { Range } from '../src/types.js';

/** A fake page: each failure ID holds on some ranges of widths. It counts distinct widths. */
function fakePage(truth: Record<string, Range[]>) {
  const asked = new Set<number>();
  const presentAt = async (width: number): Promise<ReadonlySet<string>> => {
    asked.add(width);
    return new Set(
      Object.entries(truth)
        .filter(([, ranges]) => ranges.some(([a, b]) => width >= a && width <= b))
        .map(([id]) => id),
    );
  };
  return { presentAt, asked };
}

const samples = sampledWidths(320, 1440, 16, []);

describe('exact ranges', () => {
  test('AC3.1 bisection finds exact boundaries', async () => {
    const truth: Record<string, Range[]> = {
      a: [[337, 612]],
      b: [
        [400, 500],
        [900, 1000],
      ],
      c: [[797, 797]],
    };
    const { presentAt, asked } = fakePage(truth);
    const seen = ['a', 'b', 'c'];
    const steps: string[] = [];
    const ranges = await exactRanges(samples, seen, presentAt, (id, w, present) => {
      steps.push(`${id}:${w}:${present}`);
    });
    expect(Object.fromEntries(ranges)).toEqual({ a: [[337, 612]], b: truth.b });
    // c lies between two samples (784 and 800) and is never seen: bisection only refines what
    // the samples show.
    expect(ranges.has('c')).toBe(false);
    // Each boundary costs about log2(16) = 4 probes beyond the samples.
    expect(asked.size - samples.length).toBeLessThanOrEqual(6 * 4);
    expect(steps.length).toBeGreaterThan(0);
  });

  test('AC3.1 a failure present at max extends to max', async () => {
    const { presentAt } = fakePage({
      wide: [[1200, 5000]],
      narrow: [[0, 351]],
      always: [[0, 9999]],
    });
    const ranges = await exactRanges(samples, ['wide', 'narrow', 'always'], presentAt);
    expect(ranges.get('wide')).toEqual([[1200, 1440]]);
    expect(ranges.get('narrow')).toEqual([[320, 351]]);
    expect(ranges.get('always')).toEqual([[320, 1440]]);
  });

  test('ranges of the same failure stay separate when a sample between them is clean', async () => {
    const { presentAt } = fakePage({
      x: [
        [320, 330],
        [340, 1440],
      ],
    });
    // 336 is a sample where x is absent, so the gap is kept.
    expect((await exactRanges(samples, ['x'], presentAt)).get('x')).toEqual([
      [320, 330],
      [340, 1440],
    ]);
  });
});

describe('small-range scan', () => {
  /** The demo fixture's grid: block up to 767, a 2-column grid at 768, a flex row from 769. */
  const grid = async (width: number): Promise<ReadonlyMap<string, string>> =>
    new Map([
      ['section.grid:nth-of-type(5)', width <= 767 ? '1+1+1' : width === 768 ? '2+1' : '3'],
      ['section.layout:nth-of-type(2)', width <= 767 ? '1+1' : '2'],
    ]);

  test('AC2.5 the grid at 768 only', async () => {
    expect(await smallRanges([768, 769], 320, 1440, grid)).toEqual([
      {
        container: 'section.grid:nth-of-type(5)',
        range: [768, 768],
        arrangement: '2+1',
        before: '1+1+1',
        after: '3',
      },
    ]);
  });

  test('AC2.5 runs up to 4 px count, longer runs and runs at a window edge do not', async () => {
    const run = (first: number, last: number) => async (w: number) =>
      new Map([['div.c', w < first ? 'A' : w <= last ? 'B' : 'C']]);
    expect((await smallRanges([600], 320, 1440, run(600, 603))).map((s) => s.range)).toEqual([
      [600, 603],
    ]);
    expect(await smallRanges([600], 320, 1440, run(600, 604))).toEqual([]);
    // The window is 595..605: a run that starts at its first width has no known "before".
    expect(await smallRanges([600], 320, 1440, run(590, 596))).toEqual([]);
    // The window is cut at min and max.
    expect(await smallRanges([321], 320, 1440, run(320, 321))).toEqual([]);
    // A neighbour without an arrangement (the container hidden) isn't a different arrangement.
    const hidden = async (w: number) =>
      new Map(w === 600 ? [['div.c', 'B']] : w < 600 ? [] : [['div.c', 'C']]);
    expect(await smallRanges([600], 320, 1440, hidden)).toEqual([]);
  });
});

test('subtractRanges and middle', () => {
  expect(subtractRanges([[768, 768]], [[768, 768]])).toEqual([]);
  expect(
    subtractRanges(
      [
        [700, 800],
        [900, 950],
      ],
      [[768, 769]],
    ),
  ).toEqual([
    [700, 767],
    [770, 800],
    [900, 950],
  ]);
  expect(subtractRanges([[700, 800]], [[600, 700]])).toEqual([[701, 800]]);
  expect(middle([320, 399])).toBe(359);
  expect(middle([768, 768])).toBe(768);
});
