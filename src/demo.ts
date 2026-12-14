import { fileURLToPath } from 'node:url';
import { formatRanges } from './report/common.js';
import type { Culprit, PageResult, Range } from './types.js';

/** The bundled demo fixture: `fixtures/demo.html` in the installed package (SPEC §4.8). */
export const DEMO_FIXTURE = fileURLToPath(new URL('../fixtures/demo.html', import.meta.url));

/** The failures the demo must find, with their exact ranges, all confirmed (SPEC §12.2). */
export const DEMO_EXPECTED: readonly { id: string; ranges: Range[] }[] = [
  { id: 'viewport-protrusion@section:nth-of-type(1) > div.promo', ranges: [[320, 399]] },
  { id: 'clipped-content@section:nth-of-type(6) > div.btn#x', ranges: [[320, 796]] },
  { id: 'clipped-content@section:nth-of-type(11) > div.teaser#y', ranges: [[320, 599]] },
  {
    id: 'collision@section.toolbar:nth-of-type(3) > div.logo:nth-of-type(1) | section.toolbar:nth-of-type(3) > div.search:nth-of-type(2)',
    ranges: [[320, 419]],
  },
  { id: 'wrapping@section:nth-of-type(4) > nav.nav > a:nth-of-type(4)', ranges: [[540, 719]] },
  {
    id: 'element-protrusion@section.layout:nth-of-type(2) > div.sidebar:nth-of-type(1) > div.badge-table',
    ranges: [[768, 956]],
  },
  { id: 'small-range@section.grid:nth-of-type(5)', ranges: [[768, 768]] },
];

const PROMO = 'viewport-protrusion@section:nth-of-type(1) > div.promo';
const BADGE =
  'element-protrusion@section.layout:nth-of-type(2) > div.sidebar:nth-of-type(1) > div.badge-table';
const GRID = 'small-range@section.grid:nth-of-type(5)';

/** The culprits AC4.3 fixes: whether each declaration is a confirmed culprit of its failure. */
const DEMO_CULPRITS: readonly { failure: string; declaration: string; confirmed: boolean }[] = [
  { failure: PROMO, declaration: 'demo.html:13 .promo { min-width: 400px }', confirmed: true },
  { failure: PROMO, declaration: 'demo.html:13 .promo { width: 100% }', confirmed: false },
  { failure: BADGE, declaration: 'demo.html:18 .badge-table { width: 240px }', confirmed: true },
];

/** The small-range failure's note (AC4.4). */
const DEMO_NOTE =
  'no rule applies at 768: `(max-width: 767px)` ends at 767 and `(min-width: 769px)` starts at 769';

function declarationOf(c: Culprit): string {
  return `${c.source}:${c.line} ${c.selector} { ${c.property}: ${c.value} }`;
}

function sameRanges(a: readonly Range[], b: readonly Range[]): boolean {
  return a.length === b.length && a.every(([x, y], i) => x === b[i]?.[0] && y === b[i]?.[1]);
}

/**
 * How the demo fixture's result differs from SPEC §12.2, AC4.3 and AC4.4, one line per
 * difference; empty when it matches (AC9.1). Other confirmed culprits may appear (§12.2).
 */
export function demoDifferences(page: PageResult): string[] {
  if (page.error !== null) return [`the page couldn't be swept: ${page.error}`];
  const differences: string[] = [];
  const found = new Map(page.failures.map((f) => [f.id, f]));
  const expected = new Set(DEMO_EXPECTED.map((e) => e.id));
  for (const want of DEMO_EXPECTED) {
    const failure = found.get(want.id);
    if (failure === undefined) {
      differences.push(`missing: ${want.id} at ${formatRanges(want.ranges)}`);
    } else if (!failure.confirmed) {
      differences.push(`not confirmed: ${want.id}`);
    } else if (!sameRanges(failure.ranges, want.ranges)) {
      differences.push(
        `${want.id} at ${formatRanges(failure.ranges)}, expected ${formatRanges(want.ranges)}`,
      );
    }
  }
  for (const failure of page.failures) {
    if (!expected.has(failure.id)) {
      differences.push(`unexpected: ${failure.id} at ${formatRanges(failure.ranges)}`);
    }
  }
  for (const failure of page.resize_only) {
    differences.push(`unexpected resize-only: ${failure.id} at ${formatRanges(failure.ranges)}`);
  }
  for (const want of DEMO_CULPRITS) {
    const failure = found.get(want.failure);
    if (failure === undefined) continue;
    const culprit = failure.culprits.find((c) => declarationOf(c) === want.declaration);
    const confirmed = culprit?.result === 'confirmed';
    if (confirmed !== want.confirmed) {
      differences.push(
        `${want.declaration} ${confirmed ? 'is' : "isn't"} a confirmed culprit of ${want.failure}`,
      );
    }
  }
  const grid = found.get(GRID);
  if (grid !== undefined && grid.note !== DEMO_NOTE) {
    differences.push(`${GRID} has the note ${JSON.stringify(grid.note)}`);
  }
  return differences;
}
