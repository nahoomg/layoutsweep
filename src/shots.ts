import type { Page } from 'playwright';

/** The space kept around the outlined boxes, in CSS pixels (AC5.1). */
export const SHOT_MARGIN = 40;

/** An element to outline: red for a failing element, blue for an `element-protrusion` parent. */
export interface Outline {
  sel: string;
  color: 'red' | 'blue';
}

/** A crop in page coordinates. */
export interface Clip {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Draws the outlines (SPEC §6.9) and returns the crop: the union of the outlined boxes plus
 * `margin` on each side, clamped to the page's scroll size. It runs in the page, so it's
 * self-contained.
 */
function drawOutlines({ outlines, margin }: { outlines: Outline[]; margin: number }): Clip | null {
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  let scrolled = false;
  for (const { sel, color } of outlines) {
    const el = document.querySelector(sel);
    if (el === null) continue;
    if (!scrolled) {
      el.scrollIntoView({ block: 'center' });
      scrolled = true;
    }
    const box = el.getBoundingClientRect();
    const x = box.left + window.scrollX;
    const y = box.top + window.scrollY;
    const outline = document.createElement('div');
    outline.setAttribute('data-layoutsweep', '');
    // Important inline styles, so no page rule can hide or move the outline.
    const set = (name: string, value: string): void => {
      outline.style.setProperty(name, value, 'important');
    };
    set('all', 'initial');
    set('display', 'block');
    set('position', 'absolute');
    set('box-sizing', 'border-box');
    set('left', `${x}px`);
    set('top', `${y}px`);
    set('width', `${box.width}px`);
    set('height', `${box.height}px`);
    set('outline', `2px solid ${color}`);
    set('outline-offset', '-2px');
    set('pointer-events', 'none');
    set('z-index', '2147483647');
    document.documentElement.appendChild(outline);
    // A positioned root moves absolute boxes: shift the outline onto the element.
    const placed = outline.getBoundingClientRect();
    set('left', `${x + box.left - placed.left}px`);
    set('top', `${y + box.top - placed.top}px`);
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + box.width);
    bottom = Math.max(bottom, y + box.height);
  }
  if (!Number.isFinite(left)) return null;
  const root = document.documentElement;
  const body = document.body;
  const pageWidth = Math.max(root.scrollWidth, body?.scrollWidth ?? 0);
  const pageHeight = Math.max(root.scrollHeight, body?.scrollHeight ?? 0);
  const x0 = Math.max(0, Math.floor(left - margin));
  const y0 = Math.max(0, Math.floor(top - margin));
  const x1 = Math.min(pageWidth, Math.ceil(right + margin));
  const y1 = Math.min(pageHeight, Math.ceil(bottom + margin));
  return { x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) };
}

/** Removes every outline. It runs in the page. */
function removeOutlines(): number {
  const outlines = document.querySelectorAll('[data-layoutsweep]');
  for (const outline of outlines) outline.remove();
  return outlines.length;
}

/**
 * Outlines the elements, takes a full-page screenshot cropped to them, and removes the outlines
 * right after (SPEC §6.9, AC5.1, AC5.2). The page must already be at the failure's middle width.
 * Returns null when none of the elements is on the page.
 */
export async function screenshot(page: Page, outlines: readonly Outline[]): Promise<Buffer | null> {
  try {
    const clip = await page.evaluate(drawOutlines, {
      outlines: [...outlines],
      margin: SHOT_MARGIN,
    });
    if (clip === null) return null;
    return await page.screenshot({ clip, fullPage: true });
  } finally {
    await page.evaluate(removeOutlines);
  }
}
