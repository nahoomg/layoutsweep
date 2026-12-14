import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ElementRecord, Snapshot } from '../../src/types.js';

const dir = fileURLToPath(new URL('../snapshots', import.meta.url));

/** An element record: a selector and a box, with defaults for everything else. */
export function el(
  sel: string,
  box: [x: number, y: number, w: number, h: number],
  more: Partial<ElementRecord> = {},
): ElementRecord {
  const [x, y, w, h] = box;
  return {
    sel,
    parent: -1,
    x,
    y,
    w,
    h,
    display: 'block',
    visibility: 'visible',
    position: 'static',
    opacity: 1,
    overflowX: 'visible',
    overflowY: 'visible',
    textOverflow: 'clip',
    lineClamp: 'none',
    clip: 'auto',
    clipOverX: 0,
    clipOverY: 0,
    ...more,
  };
}

/** A snapshot at viewport width `vw`. The scroll width defaults to the widest right edge. */
export function snap(vw: number, els: ElementRecord[], sw?: number): Snapshot {
  return { vw, sw: sw ?? Math.max(vw, ...els.map((e) => e.x + e.w)), els, truncated: false };
}

/** The recorded demo fixture snapshot at one width (SPEC §9.2). */
export function recorded(width: number): Snapshot {
  return JSON.parse(readFileSync(join(dir, `demo-${width}.json`), 'utf8')) as Snapshot;
}

/** Every recorded demo fixture snapshot, by width. */
export function allRecorded(): Map<number, Snapshot> {
  const widths = readdirSync(dir)
    .map((f) => /^demo-(\d+)\.json$/.exec(f)?.[1])
    .filter((w): w is string => w !== undefined)
    .map(Number)
    .sort((a, b) => a - b);
  return new Map(widths.map((w) => [w, recorded(w)]));
}
