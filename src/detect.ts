import type { ElementRecord, FailureType, Snapshot } from './types.js';

/** One detector finding at one width (SPEC §6.5). */
export interface Finding {
  /** `<type>@<selectors joined by " | ">`, plus `#x` or `#y` for clipped content (SPEC §4.3). */
  id: string;
  type: FailureType;
  elements: string[];
  detail: string;
}

/** Room for floating-point noise in differences that are exact in CSS pixels. */
const EPSILON = 1e-6;

/** True when a measured difference is at least 1 CSS pixel: every threshold (SPEC §6.5). */
export function atLeast1(d: number): boolean {
  return d >= 1 - EPSILON;
}

export function right(e: ElementRecord): number {
  return e.x + e.w;
}

export function bottom(e: ElementRecord): number {
  return e.y + e.h;
}

/** AC2.7: displayed, `visibility: visible`, not transparent, and more than 1 px on both axes. */
export function visible(e: ElementRecord): boolean {
  return e.display !== 'none' && e.visibility === 'visible' && e.opacity > 0 && e.w > 1 && e.h > 1;
}

/** Whether an overflow value keeps content inside the box: everything but `visible`. */
export function clips(overflow: string): boolean {
  return (
    overflow === 'hidden' || overflow === 'clip' || overflow === 'auto' || overflow === 'scroll'
  );
}

/** A length for a detail: whole pixels as they are, others to two decimals. */
export function px(n: number): string {
  return String(Math.round(n * 100) / 100);
}

function finding(type: FailureType, elements: string[], detail: string, suffix = ''): Finding {
  return { id: `${type}@${elements.join(' | ')}${suffix}`, type, elements, detail };
}

/**
 * The reference of a set of elements is the snapshot at the widest sampled width where all of
 * them are visible (SPEC §3.1, ADR 0001). This index answers that from the sampled snapshots.
 */
export class References {
  /** Sampled widths, widest first, each with its visible records by selector. */
  readonly #visible: [number, Map<string, ElementRecord>][];
  readonly #cache = new Map<string, ElementRecord[] | null>();

  constructor(sampled: ReadonlyMap<number, Snapshot>) {
    this.#visible = [...sampled]
      .sort(([a], [b]) => b - a)
      .map(([width, snap]) => [width, new Map(snap.els.filter(visible).map((e) => [e.sel, e]))]);
  }

  /** The records of `sels`, in order, at their reference, or null when no sampled width shows them all. */
  of(sels: readonly string[]): ElementRecord[] | null {
    const key = sels.join('\n');
    const cached = this.#cache.get(key);
    if (cached !== undefined) return cached;
    let found: ElementRecord[] | null = null;
    for (const [, records] of this.#visible) {
      const all: ElementRecord[] = [];
      for (const sel of sels) {
        const record = records.get(sel);
        if (record === undefined) break;
        all.push(record);
      }
      if (all.length === sels.length) {
        found = all;
        break;
      }
    }
    this.#cache.set(key, found);
    return found;
  }

  /** The width of the reference of `sels`, or null. */
  widthOf(sels: readonly string[]): number | null {
    const records = this.of(sels);
    if (records === null) return null;
    return this.#visible.find(([, map]) => map.get(sels[0] ?? '') === records[0])?.[0] ?? null;
  }
}

/** The collected parent of an element, if any. */
function parentOf(snap: Snapshot, e: ElementRecord): ElementRecord | undefined {
  return e.parent >= 0 ? snap.els[e.parent] : undefined;
}

/**
 * AC2.1: when the page scrolls sideways, each outermost visible element whose right edge passes
 * the viewport by 1 px or more, unless an ancestor that clips horizontally fits the viewport.
 */
export function viewportProtrusion(snap: Snapshot): Finding[] {
  const vw = snap.vw;
  if (!atLeast1(snap.sw - vw)) return [];
  const found: Finding[] = [];
  for (const e of snap.els) {
    if (!visible(e) || !atLeast1(right(e) - vw)) continue;
    const parent = parentOf(snap, e);
    if (parent !== undefined && atLeast1(right(parent) - vw)) continue;
    let contained = false;
    for (let a = parent; a !== undefined; a = parentOf(snap, a)) {
      if (clips(a.overflowX) && !atLeast1(right(a) - vw)) {
        contained = true;
        break;
      }
    }
    if (contained) continue;
    found.push(
      finding(
        'viewport-protrusion',
        [e.sel],
        `right edge at ${px(right(e))} px in a ${px(vw)} px viewport`,
      ),
    );
  }
  return found;
}

/** How far e reaches out of p on the sides where p doesn't clip; 0 when it stays inside. */
function outside(e: ElementRecord, p: ElementRecord): number {
  let n = 0;
  if (!clips(p.overflowX)) n = Math.max(n, right(e) - right(p), p.x - e.x);
  if (!clips(p.overflowY)) n = Math.max(n, bottom(e) - bottom(p), p.y - e.y);
  return n;
}

/**
 * AC2.2: a visible element 1 px or more outside its visible parent, on an axis where the parent
 * doesn't clip, while it's inside the parent at their reference. Fixed elements, `inline` and
 * `contents` parents, and elements that pass the viewport are left out.
 */
export function elementProtrusion(snap: Snapshot, refs: References): Finding[] {
  const found: Finding[] = [];
  for (const e of snap.els) {
    if (!visible(e) || e.position === 'fixed' || atLeast1(right(e) - snap.vw)) continue;
    const p = parentOf(snap, e);
    if (p === undefined || !visible(p) || p.display === 'inline' || p.display === 'contents') {
      continue;
    }
    const n = outside(e, p);
    if (!atLeast1(n)) continue;
    const ref = refs.of([e.sel, p.sel]);
    if (ref === null || ref[0] === undefined || ref[1] === undefined) continue;
    if (atLeast1(outside(ref[0], ref[1]))) continue;
    found.push(finding('element-protrusion', [e.sel], `out of ${p.sel} by ${px(n)} px`));
  }
  return found;
}

/** Runs the snapshot detectors on one snapshot (AC2.8). */
export function detect(snap: Snapshot, refs: References): Finding[] {
  return [...viewportProtrusion(snap), ...elementProtrusion(snap, refs)];
}
