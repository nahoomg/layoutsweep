import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
  clippedContent,
  collision,
  detect,
  elementProtrusion,
  References,
  viewportProtrusion,
  wrapping,
} from '../src/detect.js';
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
const LOGO = 'section.toolbar:nth-of-type(3) > div.logo:nth-of-type(1)';
const SEARCH = 'section.toolbar:nth-of-type(3) > div.search:nth-of-type(2)';
const NAV4 = 'section:nth-of-type(4) > nav.nav > a:nth-of-type(4)';
const GRID3 = 'section.grid:nth-of-type(5) > div:nth-of-type(3)';
const BTN = 'section:nth-of-type(6) > div.btn';
const TEASER = 'section:nth-of-type(11) > div.teaser';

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

describe('collision', () => {
  const wide = snap(1000, [el('div.a', [0, 0, 100, 50]), el('div.b', [200, 0, 100, 50])]);
  const narrow = (a: Partial<ElementRecord> = {}, b: Partial<ElementRecord> = {}): Snapshot =>
    snap(400, [el('div.a', [0, 0, 100, 50], a), el('div.b', [90, 10, 100, 50], b)]);
  const check = (a: Partial<ElementRecord> = {}, b: Partial<ElementRecord> = {}) => {
    const n = narrow(a, b);
    return collision(n, refsOf(wide, n));
  };

  test('AC2.3 logo and search at 419, not at 420', () => {
    expect(collision(recorded(419), refs)).toEqual([
      {
        id: `collision@${LOGO} | ${SEARCH}`,
        type: 'collision',
        elements: [LOGO, SEARCH],
        detail: 'overlap of 1 × 40 px',
      },
    ]);
    expect(collision(recorded(420), refs)).toEqual([]);
  });

  test('AC2.3 fixed and inline elements, non-siblings and reference overlaps are excluded', () => {
    expect(check().map((f) => f.detail)).toEqual(['overlap of 10 × 40 px']);
    expect(check({ position: 'fixed' })).toEqual([]);
    // An inline box is the union of its lines (ADR 0004).
    expect(check({}, { display: 'inline' })).toEqual([]);
    expect(check({}, { display: 'inline-block' })).toHaveLength(1);
    // Less than 1 px on either axis isn't an overlap.
    const thin = snap(400, [el('div.a', [0, 0, 100, 50]), el('div.b', [99.5, 0, 100, 50])]);
    expect(collision(thin, refsOf(wide, thin))).toEqual([]);
    // Elements are named in document order, whatever their positions.
    const swapped = snap(400, [el('div.a', [90, 0, 100, 50]), el('div.b', [0, 10, 100, 50])]);
    expect(collision(swapped, refsOf(wide, swapped)).map((f) => f.elements)).toEqual([
      ['div.a', 'div.b'],
    ]);
    // Only siblings collide: c lands on a, but its parent is b.
    const cousins = (vw: number, cx: number): Snapshot =>
      snap(vw, [
        el('div.a', [0, 0, 100, 50]),
        el('div.b', [200, 0, 300, 50]),
        el('div.b > div.c', [cx, 0, 100, 50], { parent: 1 }),
      ]);
    const near = cousins(400, 50);
    expect(collision(near, refsOf(cousins(1000, 250), near))).toEqual([]);
    // Overlapping at the reference already: intended, never a failure.
    const n = narrow();
    expect(collision(n, refsOf(snap(1000, n.els), n))).toEqual([]);
  });
});

describe('wrapping', () => {
  const kids = (tops: number[], more: Partial<ElementRecord>[] = []) =>
    tops.map((y, i) =>
      el(`div.c > a:nth-of-type(${i + 1})`, [(i % 3) * 100, y, 90, 20], {
        parent: 0,
        ...more[i],
      }),
    );
  const wide = snap(1000, [el('div.c', [0, 0, 1000, 20]), ...kids([0, 0, 0, 0])]);

  test('AC2.4 the nav at 600, and not as 2+2 at 400', () => {
    expect(wrapping(recorded(600), refs)).toEqual([
      { id: `wrapping@${NAV4}`, type: 'wrapping', elements: [NAV4], detail: 'rows 3+1' },
    ]);
    expect(wrapping(recorded(540), refs).map((f) => f.id)).toEqual([`wrapping@${NAV4}`]);
    expect(wrapping(recorded(539), refs)).toEqual([]);
    expect(wrapping(recorded(400), refs)).toEqual([]);
    expect(wrapping(recorded(720), refs)).toEqual([]);
  });

  test('AC2.4 rows, the reference row and inline children', () => {
    const at = (tops: number[], more: Partial<ElementRecord>[] = []) => {
      const n = snap(400, [el('div.c', [0, 0, 400, 60]), ...kids(tops, more)]);
      return wrapping(n, refsOf(wide, n)).map((f) => `${f.elements[0]} ${f.detail}`);
    };
    expect(at([0, 0, 0, 30])).toEqual(['div.c > a:nth-of-type(4) rows 3+1']);
    expect(at([0, 0, 30, 60])).toEqual(['div.c > a:nth-of-type(4) rows 2+1+1']);
    expect(at([0, 0, 30, 30])).toEqual([]);
    expect(at([0, 30, 60, 90])).toEqual([]);
    expect(at([0, 0.4, 0, 30.4])).toEqual(['div.c > a:nth-of-type(4) rows 3+1']);
    // Out-of-flow children don't count, and neither do inline ones (ADR 0004).
    expect(at([0, 0, 0, 30], [{}, {}, {}, { position: 'absolute' }])).toEqual([]);
    expect(at([0, 0, 30])).toEqual(['div.c > a:nth-of-type(3) rows 2+1']);
    expect(at([0, 0, 30], [{ display: 'inline' }])).toEqual([]);
    // Children that weren't on one row at their reference are left alone.
    const staggered = snap(1000, [el('div.c', [0, 0, 1000, 20]), ...kids([0, 0, 0, 1])]);
    const n = snap(400, [el('div.c', [0, 0, 400, 60]), ...kids([0, 0, 0, 30])]);
    expect(wrapping(n, refsOf(staggered, n))).toEqual([]);
  });
});

describe('clipped-content', () => {
  const wide = snap(1000, [
    el('div.x', [0, 0, 300, 30], { overflowX: 'hidden', overflowY: 'hidden' }),
  ]);
  const check = (more: Partial<ElementRecord>) => {
    const n = snap(400, [
      el('div.x', [0, 0, 100, 30], { overflowX: 'hidden', overflowY: 'hidden', ...more }),
    ]);
    return clippedContent(n, refsOf(wide, n)).map((f) => `${f.id} ${f.detail}`);
  };

  test('AC2.6 the button at 796 but not 797, the teaser at 599 but not 600', () => {
    const ids = (w: number) => clippedContent(recorded(w), refs);
    expect(ids(796).find((f) => f.elements[0] === BTN)).toEqual({
      id: `clipped-content@${BTN}#x`,
      type: 'clipped-content',
      elements: [BTN],
      detail: '1 px of content hidden at the right',
    });
    expect(ids(797).filter((f) => f.elements[0] === BTN)).toEqual([]);
    expect(ids(599).find((f) => f.elements[0] === TEASER)).toEqual({
      id: `clipped-content@${TEASER}#y`,
      type: 'clipped-content',
      elements: [TEASER],
      detail: '10 px of content hidden at the bottom',
    });
    expect(ids(600).filter((f) => f.elements[0] === TEASER)).toEqual([]);
  });

  test('AC2.6 ellipsis, line clamp and legacy clip are excluded', () => {
    expect(check({ clipOverX: 20, clipOverY: 5 })).toEqual([
      'clipped-content@div.x#x 20 px of content hidden at the right',
      'clipped-content@div.x#y 5 px of content hidden at the bottom',
    ]);
    expect(check({ clipOverX: 20, clipOverY: 5, textOverflow: 'ellipsis' })).toEqual([
      'clipped-content@div.x#y 5 px of content hidden at the bottom',
    ]);
    expect(check({ clipOverX: 20, clipOverY: 5, lineClamp: '3' })).toEqual([
      'clipped-content@div.x#x 20 px of content hidden at the right',
    ]);
    expect(check({ clipOverX: 20, clipOverY: 5, clip: 'rect(0px, 0px, 0px, 0px)' })).toEqual([]);
    expect(check({ clipOverX: 0.9 })).toEqual([]);
    // Clipped at the reference already: intended.
    const n = snap(400, [el('div.x', [0, 0, 100, 30], { overflowX: 'hidden', clipOverX: 20 })]);
    expect(clippedContent(n, refsOf(snap(1000, n.els), n))).toEqual([]);
    // The fixture's ellipsis (N3) and screen-reader text (N4) are never reported.
    for (const [, s] of fixture) {
      const found = clippedContent(s, refs).map((f) => f.id);
      expect(found.filter((id) => id.includes('btn2') || id.includes('sr-only'))).toEqual([]);
    }
  });
});

test('AC2.7 invisible elements never take part', () => {
  const variants: Partial<ElementRecord>[] = [
    { display: 'none' },
    { visibility: 'hidden' },
    { visibility: 'collapse' },
    { opacity: 0 },
    { w: 1 },
    { h: 1 },
  ];
  /** Each scenario gives one failure for a visible target, and none for an invisible one. */
  const scenarios: ((target: Partial<ElementRecord>) => number)[] = [
    (t) => viewportProtrusion(snap(400, [el('div.v', [0, 0, 500, 20], t)], 500)).length,
    (t) => {
      const w = snap(1000, [
        el('div.p', [0, 0, 500, 100]),
        el('div.p > div.e', [0, 0, 100, 50], { parent: 0 }),
      ]);
      const n = snap(400, [
        el('div.p', [0, 0, 200, 100]),
        el('div.p > div.e', [150, 0, 100, 50], { parent: 0, ...t }),
      ]);
      return elementProtrusion(n, refsOf(w, n)).length;
    },
    (t) => {
      const w = snap(1000, [
        el('div.p', [0, 0, 500, 100]),
        el('div.p > div.e', [0, 0, 100, 50], { parent: 0 }),
      ]);
      const n = snap(400, [
        el('div.p', [0, 0, 200, 100], t),
        el('div.p > div.e', [150, 0, 100, 50], { parent: 0 }),
      ]);
      return elementProtrusion(n, refsOf(w, n)).length;
    },
    (t) => {
      const w = snap(1000, [el('div.a', [0, 0, 100, 50]), el('div.b', [200, 0, 100, 50])]);
      const n = snap(400, [el('div.a', [0, 0, 100, 50]), el('div.b', [90, 10, 100, 50], t)]);
      return collision(n, refsOf(w, n)).length;
    },
    (t) => {
      const row = (tops: number[], first: Partial<ElementRecord>) =>
        tops.map((y, i) =>
          el(`div.c > b:nth-of-type(${i + 1})`, [i * 100, y, 90, 20], {
            parent: 0,
            ...(i === 0 ? first : {}),
          }),
        );
      const w = snap(1000, [el('div.c', [0, 0, 1000, 20]), ...row([0, 0, 0], {})]);
      const n = snap(400, [el('div.c', [0, 0, 400, 50]), ...row([0, 0, 30], t)]);
      return wrapping(n, refsOf(w, n)).length;
    },
    (t) => {
      const w = snap(1000, [el('div.x', [0, 0, 300, 30], { overflowX: 'hidden' })]);
      const n = snap(400, [
        el('div.x', [0, 0, 100, 30], { overflowX: 'hidden', clipOverX: 50, ...t }),
      ]);
      return clippedContent(n, refsOf(w, n)).length;
    },
  ];
  for (const [i, scenario] of scenarios.entries()) {
    expect(scenario({}), `scenario ${i} with a visible target`).toBe(1);
    for (const variant of variants) {
      expect(scenario(variant), `scenario ${i} with ${JSON.stringify(variant)}`).toBe(0);
    }
  }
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

test('AC2.8 the detectors import nothing from playwright and run on snapshots', () => {
  const source = readFileSync(new URL('../src/detect.ts', import.meta.url), 'utf8');
  expect([...source.matchAll(/^import .*$/gm)].map((m) => m[0])).toEqual([
    "import type { ElementRecord, FailureType, Snapshot } from './types.js';",
  ]);
  const expected: Record<number, string[]> = {
    320: ['vp', 'collision', 'btn#x', 'teaser#y'],
    359: ['vp', 'collision', 'btn#x', 'teaser#y'],
    399: ['vp', 'collision', 'btn#x', 'teaser#y'],
    400: ['collision', 'btn#x', 'teaser#y'],
    419: ['collision', 'btn#x', 'teaser#y'],
    420: ['btn#x', 'teaser#y'],
    539: ['btn#x', 'teaser#y'],
    540: ['nav', 'btn#x', 'teaser#y'],
    599: ['nav', 'btn#x', 'teaser#y'],
    600: ['nav', 'btn#x'],
    719: ['nav', 'btn#x'],
    720: ['btn#x'],
    767: ['btn#x'],
    // The grid's third child wraps at 768; Phase 3's small-range rule removes it (AC2.4).
    768: ['badge', 'grid', 'btn#x'],
    769: ['badge', 'btn#x'],
    796: ['badge', 'btn#x'],
    797: ['badge'],
    956: ['badge'],
    957: [],
    1440: [],
  };
  const names: Record<string, string> = {
    [`viewport-protrusion@${PROMO}`]: 'vp',
    [`collision@${LOGO} | ${SEARCH}`]: 'collision',
    [`clipped-content@${BTN}#x`]: 'btn#x',
    [`clipped-content@${TEASER}#y`]: 'teaser#y',
    [`wrapping@${NAV4}`]: 'nav',
    [`wrapping@${GRID3}`]: 'grid',
    [`element-protrusion@${BADGE}`]: 'badge',
  };
  expect([...fixture.keys()]).toEqual(Object.keys(expected).map(Number));
  for (const [width, s] of fixture) {
    const found = detect(s, refs).map((f) => names[f.id] ?? f.id);
    expect(found, `at ${width}`).toEqual(expected[width]);
  }
});
