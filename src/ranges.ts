import type { Range } from './types.js';

/** The failure IDs present at a width. Collecting is the caller's job, and it caches. */
export type PresenceAt = (width: number) => Promise<ReadonlySet<string>>;

/** The arrangement of each container at a width: its rows' sizes, top first, joined by "+". */
export type ArrangementsAt = (width: number) => Promise<ReadonlyMap<string, string>>;

/** One small-range layout: a container's arrangement that lasts at most 4 px (SPEC §6.6). */
export interface SmallRange {
  container: string;
  range: Range;
  arrangement: string;
  /** The arrangement just before the range. */
  before: string;
  /** The arrangement just after the range. */
  after: string;
}

/** The longest run, in widths, that counts as a small range (AC2.5). */
export const SMALL_RANGE_MAX = 4;
/** How far either side of a breakpoint the small-range scan looks. */
export const SMALL_RANGE_WINDOW = 5;

/**
 * Finds the exact ranges of each failure seen at a sampled width (SPEC §6.6, AC3.1). Between
 * neighbouring samples where its presence changes, bisection finds the boundary to the pixel. It
 * assumes one change between neighbours; a failure that flickers inside one gap gets the boundary
 * bisection lands on. Failures are handled in ID order, so the widths collected are deterministic.
 */
export async function exactRanges(
  samples: readonly number[],
  ids: readonly string[],
  presentAt: PresenceAt,
  onStep?: (id: string, width: number, present: boolean) => void,
): Promise<Map<string, Range[]>> {
  const sorted = [...samples].sort((a, b) => a - b);
  const out = new Map<string, Range[]>();
  const probe = async (id: string, width: number): Promise<boolean> => {
    const present = (await presentAt(width)).has(id);
    onStep?.(id, width, present);
    return present;
  };
  for (const id of [...new Set(ids)].sort()) {
    const here: boolean[] = [];
    for (const w of sorted) here.push((await presentAt(w)).has(id));
    const ranges: Range[] = [];
    for (let i = 0; i < sorted.length; i++) {
      if (here[i] !== true) continue;
      let j = i;
      while (j + 1 < sorted.length && here[j + 1] === true) j++;
      const first =
        i === 0
          ? (sorted[0] ?? 0)
          : await boundary(sorted[i - 1] ?? 0, sorted[i] ?? 0, (w) => probe(id, w));
      const last =
        j === sorted.length - 1
          ? (sorted[j] ?? 0)
          : (await boundary(
              sorted[j] ?? 0,
              sorted[j + 1] ?? 0,
              async (w) => !(await probe(id, w)),
            )) - 1;
      ranges.push([first, last]);
      i = j;
    }
    if (ranges.length > 0) out.set(id, ranges);
  }
  return out;
}

/**
 * The first width in (lo, hi] where `test` holds, given that it fails at lo and holds at hi, by
 * bisection: about log2(hi − lo) probes.
 */
async function boundary(
  lo: number,
  hi: number,
  test: (width: number) => Promise<boolean>,
): Promise<number> {
  let a = lo;
  let b = hi;
  while (b - a > 1) {
    const mid = Math.floor((a + b) / 2);
    if (await test(mid)) b = mid;
    else a = mid;
  }
  return b;
}

/**
 * The small-range scan (SPEC §6.6, AC2.5): for each breakpoint b, every width from b−5 to b+5
 * inside [min, max]. A maximal run of one arrangement at most 4 px long, with a different
 * arrangement on both sides inside the window, is a small range. Runs found from two nearby
 * breakpoints are reported once.
 */
export async function smallRanges(
  breakpoints: readonly number[],
  min: number,
  max: number,
  arrangementsAt: ArrangementsAt,
): Promise<SmallRange[]> {
  const found = new Map<string, SmallRange>();
  for (const b of [...breakpoints].sort((x, y) => x - y)) {
    const lo = Math.max(min, b - SMALL_RANGE_WINDOW);
    const hi = Math.min(max, b + SMALL_RANGE_WINDOW);
    const widths: number[] = [];
    for (let w = lo; w <= hi; w++) widths.push(w);
    const maps: ReadonlyMap<string, string>[] = [];
    for (const w of widths) maps.push(await arrangementsAt(w));
    const containers = [...new Set(maps.flatMap((m) => [...m.keys()]))].sort();
    for (const container of containers) {
      const seq = maps.map((m) => m.get(container));
      for (let s = 0; s < seq.length; ) {
        let e = s;
        while (e + 1 < seq.length && seq[e + 1] === seq[s]) e++;
        const arrangement = seq[s];
        const before = seq[s - 1];
        const after = seq[e + 1];
        const first = widths[s];
        const last = widths[e];
        if (
          arrangement !== undefined &&
          before !== undefined &&
          after !== undefined &&
          first !== undefined &&
          last !== undefined &&
          e - s + 1 <= SMALL_RANGE_MAX
        ) {
          const key = `${container}@${first}`;
          if (!found.has(key)) {
            found.set(key, { container, range: [first, last], arrangement, before, after });
          }
        }
        s = e + 1;
      }
    }
  }
  return [...found.values()].sort(
    (a, b) =>
      a.range[0] - b.range[0] ||
      (a.container < b.container ? -1 : a.container > b.container ? 1 : 0),
  );
}

/** Removes the widths of `cut` from `ranges`, keeping what's left as ranges. */
export function subtractRanges(ranges: readonly Range[], cut: readonly Range[]): Range[] {
  let out: Range[] = ranges.map(([a, b]) => [a, b]);
  for (const [c0, c1] of cut) {
    const next: Range[] = [];
    for (const [a, b] of out) {
      if (c1 < a || c0 > b) {
        next.push([a, b]);
        continue;
      }
      if (a < c0) next.push([a, c0 - 1]);
      if (b > c1) next.push([c1 + 1, b]);
    }
    out = next;
  }
  return out;
}

/** The middle width of a range, ⌊(first + last) / 2⌋ (SPEC §6.7). */
export function middle([first, last]: Range): number {
  return Math.floor((first + last) / 2);
}
