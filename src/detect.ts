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

/** Whether an element takes part in its parent's flow. */
export function inFlow(e: ElementRecord): boolean {
  return e.position === 'static' || e.position === 'relative' || e.position === 'sticky';
}

/**
 * Whether an element is a box of its own rather than a run of text (ADR 0004). An inline element's
 * box is the union of its line fragments, so a link that wraps covers its neighbours, and inline
 * elements on separate lines are reflowed text, not a layout.
 */
export function boxed(e: ElementRecord): boolean {
  return e.display !== 'inline';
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

/** The overlap of two boxes on each axis. */
function overlap(a: ElementRecord, b: ElementRecord): [number, number] {
  return [
    Math.min(right(a), right(b)) - Math.max(a.x, b.x),
    Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y),
  ];
}

/** Visible children by parent index, in document order. Top-level elements have parent -1. */
function childrenByParent(snap: Snapshot): Map<number, number[]> {
  const groups = new Map<number, number[]>();
  snap.els.forEach((e, i) => {
    const group = groups.get(e.parent);
    if (group === undefined) groups.set(e.parent, [i]);
    else group.push(i);
  });
  return groups;
}

/**
 * AC2.3: two visible siblings, neither fixed nor inline, that overlap by 1 px or more on both axes
 * and don't at their reference. One finding per pair, in document order.
 */
export function collision(snap: Snapshot, refs: References): Finding[] {
  const pairs: [number, number, number, number][] = [];
  for (const group of childrenByParent(snap).values()) {
    const candidates = group
      .filter((i) => {
        const e = snap.els[i];
        return e !== undefined && visible(e) && boxed(e) && e.position !== 'fixed';
      })
      .sort((i, j) => (snap.els[i]?.x ?? 0) - (snap.els[j]?.x ?? 0) || i - j);
    for (let k = 0; k < candidates.length; k++) {
      const i = candidates[k] ?? 0;
      const a = snap.els[i];
      if (a === undefined) continue;
      for (let m = k + 1; m < candidates.length; m++) {
        const j = candidates[m] ?? 0;
        const b = snap.els[j];
        if (b === undefined) continue;
        // Sorted by x: once b starts 1 px short of a's right edge or later, no later b overlaps a.
        if (!atLeast1(right(a) - b.x)) break;
        const [ox, oy] = overlap(a, b);
        if (atLeast1(ox) && atLeast1(oy)) pairs.push([Math.min(i, j), Math.max(i, j), ox, oy]);
      }
    }
  }
  pairs.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const found: Finding[] = [];
  for (const [i, j, ox, oy] of pairs) {
    const a = snap.els[i];
    const b = snap.els[j];
    if (a === undefined || b === undefined) continue;
    const ref = refs.of([a.sel, b.sel]);
    if (ref === null || ref[0] === undefined || ref[1] === undefined) continue;
    const [rx, ry] = overlap(ref[0], ref[1]);
    if (atLeast1(rx) && atLeast1(ry)) continue;
    found.push(finding('collision', [a.sel, b.sel], `overlap of ${px(ox)} × ${px(oy)} px`));
  }
  return found;
}

/** A container's visible in-flow children grouped into rows by their rounded tops, top first. */
export function rowsOf(children: readonly ElementRecord[]): ElementRecord[][] {
  const rows = new Map<number, ElementRecord[]>();
  for (const c of children) {
    const top = Math.round(c.y);
    const row = rows.get(top);
    if (row === undefined) rows.set(top, [c]);
    else row.push(c);
  }
  return [...rows].sort(([a], [b]) => a - b).map(([, row]) => row);
}

/** The visible, in-flow, boxed children of each visible collected container (SPEC §6.5, §6.6). */
export function containers(snap: Snapshot): [ElementRecord, ElementRecord[]][] {
  const out: [ElementRecord, ElementRecord[]][] = [];
  for (const [parent, group] of childrenByParent(snap)) {
    const container = snap.els[parent];
    if (container === undefined || !visible(container)) continue;
    const kids = group
      .map((i) => snap.els[i])
      .filter((e): e is ElementRecord => e !== undefined && visible(e) && inFlow(e) && boxed(e));
    out.push([container, kids]);
  }
  return out;
}

/**
 * Each container's arrangement, for the small-range scan (SPEC §6.6): the sizes of its rows of
 * visible, in-flow, boxed children, top first, joined by "+". Containers with fewer than 2 such
 * children have none.
 */
export function arrangements(snap: Snapshot): Map<string, string> {
  const out = new Map<string, string>();
  for (const [container, kids] of containers(snap)) {
    if (kids.length >= 2)
      out.set(
        container.sel,
        rowsOf(kids)
          .map((r) => r.length)
          .join('+'),
      );
  }
  return out;
}

/**
 * AC2.4: a visible container with 3 or more visible in-flow boxed children, all on one row at their
 * reference, whose children now form 2 or more rows, some row with 2 or more and the last row with
 * exactly 1. The last child is reported.
 */
export function wrapping(snap: Snapshot, refs: References): Finding[] {
  const found: Finding[] = [];
  for (const [, kids] of containers(snap)) {
    if (kids.length < 3) continue;
    const ref = refs.of(kids.map((k) => k.sel));
    if (ref === null) continue;
    const tops = ref.map((r) => r.y);
    if (atLeast1(Math.max(...tops) - Math.min(...tops))) continue;
    const rows = rowsOf(kids);
    const last = rows.at(-1);
    if (rows.length < 2 || !rows.some((r) => r.length >= 2) || last?.length !== 1) continue;
    const alone = last[0];
    if (alone === undefined) continue;
    found.push(finding('wrapping', [alone.sel], `rows ${rows.map((r) => r.length).join('+')}`));
  }
  return found;
}

/**
 * AC2.6: an element that hides overflow on an axis, whose content reaches 1 px or more past its
 * padding box there, and doesn't at its reference. Ellipsis, line clamps and legacy `clip` are
 * intended and left out.
 */
export function clippedContent(snap: Snapshot, refs: References): Finding[] {
  const found: Finding[] = [];
  for (const e of snap.els) {
    if (!visible(e) || e.clip !== 'auto') continue;
    if (atLeast1(e.clipOverX) && e.textOverflow !== 'ellipsis') {
      const ref = refs.of([e.sel])?.[0];
      if (ref !== undefined && !atLeast1(ref.clipOverX)) {
        found.push(
          finding(
            'clipped-content',
            [e.sel],
            `${px(e.clipOverX)} px of content hidden at the right`,
            '#x',
          ),
        );
      }
    }
    if (atLeast1(e.clipOverY) && e.lineClamp === 'none') {
      const ref = refs.of([e.sel])?.[0];
      if (ref !== undefined && !atLeast1(ref.clipOverY)) {
        found.push(
          finding(
            'clipped-content',
            [e.sel],
            `${px(e.clipOverY)} px of content hidden at the bottom`,
            '#y',
          ),
        );
      }
    }
  }
  return found;
}

/** Runs the five snapshot detectors on one snapshot (AC2.8). `small-range` comes from the scan. */
export function detect(snap: Snapshot, refs: References): Finding[] {
  return [
    ...viewportProtrusion(snap),
    ...elementProtrusion(snap, refs),
    ...collision(snap, refs),
    ...wrapping(snap, refs),
    ...clippedContent(snap, refs),
  ];
}
