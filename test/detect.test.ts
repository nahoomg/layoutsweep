import { describe, expect, test } from 'vitest';
import { elementProtrusion, References, viewportProtrusion } from '../src/detect.js';
import type { ElementRecord, Snapshot } from '../src/types.js';
import { allRecorded, el, recorded, snap } from './support/snapshots.js';

const fixture = allRecorded();
const refs = new References(fixture);

/** References from snapshots keyed by their viewport widths. */
function refsOf(...snaps: Snapshot[]): References {
  return new References(new Map(snaps.map((s) => [s.vw, s])));
}

const PROMO = 'section:nth-of-type(1) > div.promo';
const SIDEBAR = 'section.layout:nth-of-type(2) > div.sidebar:nth-of-type(1)';
const BADGE = `${SIDEBAR} > div.badge-table`;

describe('viewport-protrusion', () => {
  test('AC2.1 the promo at 359', () => {
    expect(viewportProtrusion(recorded(359))).toEqual([
      {
        id: `viewport-protrusion@${PROMO}`,
        type: 'viewport-protrusion',
        elements: [PROMO],
        detail: 'right edge at 400 px in a 359 px viewport',
      },
    ]);
    expect(viewportProtrusion(recorded(399))).toHaveLength(1);
    expect(viewportProtrusion(recorded(400))).toEqual([]);
  });

  test('AC2.1 nothing when an ancestor clips and fits the viewport', () => {
    const page = snap(400, [
      el('div.wrap', [0, 0, 400, 50], { overflowX: 'hidden' }),
      el('div.wrap > div.wide', [0, 0, 900, 50], { parent: 0 }),
      el('div.scroll', [0, 50, 400, 50], { overflowX: 'auto' }),
      el('div.scroll > div.inner', [0, 50, 300, 50], { parent: 2 }),
      el('div.scroll > div.inner > div.deep', [0, 50, 700, 20], { parent: 3 }),
      el('div.clipwide', [0, 120, 500, 20], { overflowX: 'hidden' }),
      el('div.clipwide > span', [0, 120, 800, 20], { parent: 5 }),
      el('div.out', [0, 140, 450, 20]),
    ]);
    // A clipping ancestor that passes the viewport itself contains nothing: it's the offender.
    expect(viewportProtrusion(page).map((f) => f.elements[0])).toEqual(['div.clipwide', 'div.out']);
    // The fixture's horizontal scroller (N2) holds a 1000 px strip at every width.
    expect(viewportProtrusion(recorded(320)).map((f) => f.elements[0])).toEqual([PROMO]);
  });

  test('AC2.1 nothing unless the page scrolls sideways', () => {
    const wide = [el('div.wide', [0, 0, 500, 20])];
    expect(viewportProtrusion(snap(400, wide, 400))).toEqual([]);
    expect(viewportProtrusion(snap(400, wide, 400.5))).toEqual([]);
    expect(viewportProtrusion(snap(400, wide, 401))).toHaveLength(1);
    // Only the outermost element is reported, and only from 1 px past the viewport.
    const nested = snap(400, [
      el('div.a', [0, 0, 500, 20]),
      el('div.a > div.b', [0, 0, 600, 20], { parent: 0 }),
      el('div.c', [0, 20, 400.5, 20]),
      el('div.d', [0, 40, 401, 20]),
    ]);
    expect(viewportProtrusion(nested).map((f) => f.elements[0])).toEqual(['div.a', 'div.d']);
  });
});

describe('element-protrusion', () => {
  const wide = (p: Partial<ElementRecord> = {}, e: Partial<ElementRecord> = {}): Snapshot =>
    snap(1000, [
      el('div.p', [0, 0, 500, 100], p),
      el('div.p > div.e', [0, 0, 100, 50], { parent: 0, ...e }),
    ]);
  const narrow = (
    p: Partial<ElementRecord> = {},
    e: Partial<ElementRecord> = {},
    box: [number, number, number, number] = [150, 0, 100, 50],
  ): Snapshot =>
    snap(400, [el('div.p', [0, 0, 200, 100], p), el('div.p > div.e', box, { parent: 0, ...e })]);
  const check = (
    p: Partial<ElementRecord> = {},
    e: Partial<ElementRecord> = {},
    box?: [number, number, number, number],
  ) => {
    const n = narrow(p, e, box);
    return elementProtrusion(n, refsOf(wide(p, e), n));
  };

  test('AC2.2 the badge at 768 and 956 but not at 767 or 957, and never the ribbon', () => {
    expect(elementProtrusion(recorded(767), refs)).toEqual([]);
    expect(elementProtrusion(recorded(768), refs)).toEqual([
      {
        id: `element-protrusion@${BADGE}`,
        type: 'element-protrusion',
        elements: [BADGE],
        detail: `out of ${SIDEBAR} by 48 px`,
      },
    ]);
    expect(elementProtrusion(recorded(956), refs).map((f) => f.detail)).toEqual([
      `out of ${SIDEBAR} by 1 px`,
    ]);
    expect(elementProtrusion(recorded(957), refs)).toEqual([]);
    for (const [, s] of fixture) {
      expect(elementProtrusion(s, refs).filter((f) => f.id.includes('ribbon'))).toEqual([]);
    }
  });

  test('AC2.2 fixed elements, inline and contents parents are excluded', () => {
    expect(check()).toEqual([
      {
        id: 'element-protrusion@div.p > div.e',
        type: 'element-protrusion',
        elements: ['div.p > div.e'],
        detail: 'out of div.p by 50 px',
      },
    ]);
    expect(check({}, { position: 'fixed' })).toEqual([]);
    expect(check({ display: 'inline' })).toEqual([]);
    expect(check({ display: 'contents' })).toEqual([]);
    // A parent that clips the axis the element is out on hides it instead.
    expect(check({ overflowX: 'hidden' })).toEqual([]);
    expect(check({ overflowX: 'auto' })).toEqual([]);
    // The other axis still counts, and so do the left and top sides.
    expect(check({ overflowX: 'hidden' }, {}, [0, 80, 100, 50]).map((f) => f.detail)).toEqual([
      'out of div.p by 30 px',
    ]);
    expect(check({}, {}, [-10, 0, 100, 50]).map((f) => f.detail)).toEqual([
      'out of div.p by 10 px',
    ]);
    expect(check({}, {}, [0, -5, 100, 50]).map((f) => f.detail)).toEqual(['out of div.p by 5 px']);
    expect(check({}, {}, [100.5, 0, 100, 50])).toEqual([]);
    // An element past the viewport is a viewport offender, not also this.
    expect(check({}, {}, [150, 0, 300, 50])).toEqual([]);
    // Outside at the reference too, like the fixture's ribbon: never a failure.
    const n = narrow();
    expect(elementProtrusion(n, refsOf(snap(1000, n.els), n))).toEqual([]);
  });
});

test('reference for an element that exists only on narrow screens', () => {
  // A menu button shows only below 768. Its reference is 767, the widest width where it shows.
  const page = (vw: number, button: [number, number, number, number] | null): Snapshot =>
    snap(vw, [
      el('header', [0, 0, vw - 100, 60]),
      el('header > button.menu', button ?? [0, 0, 0, 0], {
        parent: 0,
        display: button === null ? 'none' : 'block',
      }),
    ]);
  const sampled = new Map([
    [1440, page(1440, null)],
    [767, page(767, [600, 10, 50, 40])],
    [500, page(500, [380, 10, 50, 40])],
  ]);
  const narrowRefs = new References(sampled);
  expect(narrowRefs.widthOf(['header > button.menu'])).toBe(767);
  expect(narrowRefs.widthOf(['header'])).toBe(1440);
  expect(narrowRefs.widthOf(['header > button.menu', 'header'])).toBe(767);
  expect(narrowRefs.of(['header > nav.never'])).toBeNull();
  expect(elementProtrusion(page(767, [600, 10, 50, 40]), narrowRefs)).toEqual([]);
  expect(elementProtrusion(page(500, [380, 10, 50, 40]), narrowRefs).map((f) => f.detail)).toEqual([
    'out of header by 30 px',
  ]);
  // If it already sticks out at 767, that's its design.
  const outAtReference = new Map([
    [1440, page(1440, null)],
    [767, page(767, [650, 10, 50, 40])],
  ]);
  expect(elementProtrusion(page(500, [380, 10, 50, 40]), new References(outAtReference))).toEqual(
    [],
  );
});
