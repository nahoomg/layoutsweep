import { fileURLToPath } from 'node:url';
import type { Failure, Range } from '../../src/types.js';

/** The demo fixture's path. */
export const demoPath = fileURLToPath(new URL('../../fixtures/demo.html', import.meta.url));

/** SPEC §12.2: the demo fixture's failures in report order (first width, then ID), all confirmed. */
export const DEMO_FAILURES: [string, Range[]][] = [
  ['clipped-content@section:nth-of-type(11) > div.teaser#y', [[320, 599]]],
  ['clipped-content@section:nth-of-type(6) > div.btn#x', [[320, 796]]],
  [
    'collision@section.toolbar:nth-of-type(3) > div.logo:nth-of-type(1) | section.toolbar:nth-of-type(3) > div.search:nth-of-type(2)',
    [[320, 419]],
  ],
  ['viewport-protrusion@section:nth-of-type(1) > div.promo', [[320, 399]]],
  ['wrapping@section:nth-of-type(4) > nav.nav > a:nth-of-type(4)', [[540, 719]]],
  [
    'element-protrusion@section.layout:nth-of-type(2) > div.sidebar:nth-of-type(1) > div.badge-table',
    [[768, 956]],
  ],
  ['small-range@section.grid:nth-of-type(5)', [[768, 768]]],
];

/** Failures as `[id, ranges, confirmed]`, the part of a result that §12.2 fixes. */
export function brief(failures: readonly Failure[]): [string, Range[], boolean][] {
  return failures.map((f) => [f.id, f.ranges, f.confirmed]);
}
