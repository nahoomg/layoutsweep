import type { CollectArgs, ElementRecord, Snapshot } from './types.js';

/**
 * Collects the box and styles of every element under `body`, in document order (SPEC §6.4).
 *
 * Playwright serializes this function into the page, so it can't import anything, call
 * module-level helpers, or close over variables: everything it uses is defined inside it.
 */
export function collect(args: CollectArgs): Snapshot {
  const SKIPPED = new Set(['head', 'script', 'style', 'template', 'noscript']);
  const HIDES = new Set(['hidden', 'clip']);
  const root = document.documentElement;
  const vw = root.clientWidth;
  const sw = root.scrollWidth;
  const els: ElementRecord[] = [];
  const body = document.body;
  if (body === null) return { vw, sw, els, truncated: false };

  for (const selector of args.ignore) {
    try {
      document.createDocumentFragment().querySelector(selector);
    } catch {
      throw new Error(`invalid selector: ${selector}`);
    }
  }
  const ignore = args.ignore.join(', ');

  const idCounts = new Map<string, number>();
  for (const el of document.querySelectorAll('[id]')) {
    idCounts.set(el.id, (idCounts.get(el.id) ?? 0) + 1);
  }

  const scrollLeft = window.scrollX;
  const scrollTop = window.scrollY;
  const range = document.createRange();
  // The `:nth-of-type(n)` suffix of each child of a parent seen so far ('' when its tag is unique).
  const nthOfType = new Map<Element, string>();
  // Per collected element: whether it or an ancestor hides overflow, its border widths when it
  // hides overflow, and the farthest right and bottom edges of what it contains.
  const inClip: boolean[] = [];
  const borderRight: number[] = [];
  const borderBottom: number[] = [];
  const reachRight: number[] = [];
  const reachBottom: number[] = [];

  let truncated = false;
  const stack: [Element, number][] = [];
  for (let c = body.lastElementChild; c !== null; c = c.previousElementSibling) stack.push([c, -1]);

  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    const [el, parent] = item;
    const tag = el.localName;
    if (SKIPPED.has(tag) || (ignore !== '' && el.matches(ignore))) continue;
    if (els.length >= args.limit) {
      truncated = true;
      break;
    }
    const index = els.length;
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();

    let sel: string;
    if (el.id !== '' && idCounts.get(el.id) === 1) {
      sel = `${CSS.escape(tag)}#${CSS.escape(el.id)}`;
    } else {
      let part = CSS.escape(tag);
      for (const name of el.classList) part += `.${CSS.escape(name)}`;
      const up = el.parentElement;
      if (up !== null && !nthOfType.has(el)) {
        const counts = new Map<string, number>();
        for (const c of up.children) counts.set(c.localName, (counts.get(c.localName) ?? 0) + 1);
        const seen = new Map<string, number>();
        for (const c of up.children) {
          const n = (seen.get(c.localName) ?? 0) + 1;
          seen.set(c.localName, n);
          nthOfType.set(c, (counts.get(c.localName) ?? 0) > 1 ? `:nth-of-type(${n})` : '');
        }
      }
      part += nthOfType.get(el) ?? '';
      const parentSel = parent >= 0 ? els[parent]?.sel : undefined;
      sel = parentSel === undefined ? part : `${parentSel} > ${part}`;
    }

    const own = Number.parseFloat(style.opacity);
    const opacity = (Number.isNaN(own) ? 1 : own) * (parent >= 0 ? (els[parent]?.opacity ?? 1) : 1);
    const record: ElementRecord = {
      sel,
      parent,
      x: box.left + scrollLeft,
      y: box.top + scrollTop,
      w: box.width,
      h: box.height,
      display: style.display,
      visibility: style.visibility,
      position: style.position,
      opacity,
      overflowX: style.overflowX,
      overflowY: style.overflowY,
      textOverflow: style.textOverflow,
      lineClamp: style.getPropertyValue('-webkit-line-clamp') || 'none',
      clip: style.getPropertyValue('clip') || 'auto',
      clipOverX: 0,
      clipOverY: 0,
    };
    els.push(record);

    const hides = HIDES.has(record.overflowX) || HIDES.has(record.overflowY);
    inClip.push(hides || (parent >= 0 && inClip[parent] === true));
    borderRight.push(hides ? Number.parseFloat(style.borderRightWidth) || 0 : 0);
    borderBottom.push(hides ? Number.parseFloat(style.borderBottomWidth) || 0 : 0);
    let textRight = Number.NEGATIVE_INFINITY;
    let textBottom = Number.NEGATIVE_INFINITY;
    // Text only matters to an ancestor that hides overflow, so it's measured only inside one.
    if (inClip[index] === true && record.visibility === 'visible' && opacity > 0) {
      for (let t = el.firstChild; t !== null; t = t.nextSibling) {
        if (t.nodeType !== Node.TEXT_NODE || (t.nodeValue ?? '').trim() === '') continue;
        range.selectNodeContents(t);
        const r = range.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        textRight = Math.max(textRight, r.right + scrollLeft);
        textBottom = Math.max(textBottom, r.bottom + scrollTop);
      }
    }
    reachRight.push(textRight);
    reachBottom.push(textBottom);

    if (tag !== 'svg') {
      for (let c = el.lastElementChild; c !== null; c = c.previousElementSibling) {
        stack.push([c, index]);
      }
    }
  }

  // Children come after their parents, so a reverse pass sees every descendant before its
  // ancestors. Each element passes up its own box when it's visible, and its content on each axis
  // where it doesn't clip overflow itself. Fixed elements escape their ancestors' clipping.
  for (let i = els.length - 1; i >= 0; i--) {
    const e = els[i];
    if (e === undefined) continue;
    const contentRight = reachRight[i] ?? Number.NEGATIVE_INFINITY;
    const contentBottom = reachBottom[i] ?? Number.NEGATIVE_INFINITY;
    if (HIDES.has(e.overflowX)) {
      e.clipOverX = Math.max(0, contentRight - (e.x + e.w - (borderRight[i] ?? 0)));
    }
    if (HIDES.has(e.overflowY)) {
      e.clipOverY = Math.max(0, contentBottom - (e.y + e.h - (borderBottom[i] ?? 0)));
    }
    const p = e.parent;
    if (p < 0 || e.position === 'fixed') continue;
    const visible =
      e.display !== 'none' && e.visibility === 'visible' && e.opacity > 0 && e.w > 1 && e.h > 1;
    let right = visible ? e.x + e.w : Number.NEGATIVE_INFINITY;
    let bottom = visible ? e.y + e.h : Number.NEGATIVE_INFINITY;
    if (e.overflowX === 'visible') right = Math.max(right, contentRight);
    if (e.overflowY === 'visible') bottom = Math.max(bottom, contentBottom);
    reachRight[p] = Math.max(reachRight[p] ?? Number.NEGATIVE_INFINITY, right);
    reachBottom[p] = Math.max(reachBottom[p] ?? Number.NEGATIVE_INFINITY, bottom);
  }

  return { vw, sw, els, truncated };
}
