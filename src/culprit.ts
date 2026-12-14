import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CDPSession, Page } from 'playwright';
import { atLeast1, bottom, right, visible } from './detect.js';
import type { Failure, FailureType, Snapshot } from './types.js';

/** The failure types that get candidate declarations (AC4.1). */
export const CULPRIT_TYPES: ReadonlySet<FailureType> = new Set([
  'viewport-protrusion',
  'element-protrusion',
  'collision',
  'clipped-content',
]);

/** The most candidates checked per failure (AC4.1). */
export const MAX_CANDIDATES = 8;

/** The properties whose declarations can be candidates (SPEC §6.8). */
const PROPERTIES = new Set([
  'width',
  'min-width',
  'max-width',
  'height',
  'min-height',
  'flex',
  'flex-basis',
  'flex-shrink',
  'grid-template-columns',
  'white-space',
  'left',
  'right',
  'top',
  'margin-left',
  'margin-right',
  'padding-left',
  'padding-right',
]);

/** A value with a length in one of §6.8's units, or `nowrap`. */
const CANDIDATE_VALUE = /\d(?:px|rem|em|ch|vw|%)(?![a-z-])|\bnowrap\b/i;

/** A range in a stylesheet's text, 0-based, as CDP gives it. */
export interface SourceRange {
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
}

/** A declaration that may cause a failure (SPEC §6.8). */
export interface Candidate {
  /** The collector's selector of the element the declaration was found on. */
  owner: string;
  styleSheetId: string;
  /** The rule's selector text, such as `.promo`. */
  selector: string;
  property: string;
  value: string;
  /** The stylesheet's file name for `file://` URLs, or its URL. */
  source: string;
  /** The declaration's 1-based line in its source. */
  line: number;
  /** The rule's style text, and its range when the candidate was found. */
  styleText: string;
  styleRange: SourceRange;
  /** The declaration's range in the stylesheet. */
  range: SourceRange;
}

/** The name a report gives a stylesheet: a file's name, or the URL (SPEC §6.8). */
export function sourceName(url: string): string {
  if (url === '') return 'constructed stylesheet';
  if (url.startsWith('file:')) {
    try {
      return basename(fileURLToPath(url));
    } catch {
      return url;
    }
  }
  return url;
}

/** Where a stylesheet's text starts in its source (from `CSS.styleSheetAdded`). */
interface SheetHeader {
  sourceURL: string;
  startLine: number;
}

/**
 * A CDP session on one page that finds candidate culprits (SPEC §6.8). Chromium only. It's the
 * only place, apart from reading cross-origin media queries, that uses CDP.
 */
export class CulpritSession {
  readonly #session: CDPSession;
  readonly #page: Page;
  readonly #sheets = new Map<string, SheetHeader>();

  private constructor(page: Page, session: CDPSession) {
    this.#page = page;
    this.#session = session;
    session.on('CSS.styleSheetAdded', ({ header }) => {
      this.#sheets.set(header.styleSheetId, {
        sourceURL: header.sourceURL,
        startLine: header.startLine,
      });
    });
  }

  /**
   * Opens a session and enables the DOM and CSS domains. Call it before the page navigates, so
   * every stylesheet's header arrives (SPEC §6.8); on a loaded page, Chromium sends them on enable.
   */
  static async attach(page: Page): Promise<CulpritSession> {
    const session = await page.context().newCDPSession(page);
    const culprits = new CulpritSession(page, session);
    await session.send('DOM.enable');
    await session.send('CSS.enable');
    return culprits;
  }

  async detach(): Promise<void> {
    await this.#session.detach();
  }

  /** A stylesheet's current text. */
  async styleSheetText(styleSheetId: string): Promise<string> {
    return (await this.#session.send('CSS.getStyleSheetText', { styleSheetId })).text;
  }

  /**
   * The candidate declarations of a failure at the page's current width, at most 8 (AC4.1): from
   * the rules matched by each failing element (and, for `clipped-content`, by the descendants
   * that reach past the clipped edge), the last rule's last declaration first. `snap` is the
   * sweep's snapshot at this width.
   */
  async candidates(failure: Failure, snap: Snapshot): Promise<Candidate[]> {
    const owners = [...failure.elements];
    if (failure.type === 'clipped-content')
      owners.push(...(await this.#pastTheEdge(failure, snap)));
    const { root } = await this.#session.send('DOM.getDocument', { depth: 0 });
    const out: Candidate[] = [];
    const seen = new Set<string>();
    for (const owner of owners) {
      const { nodeId } = await this.#session.send('DOM.querySelector', {
        nodeId: root.nodeId,
        selector: owner,
      });
      if (nodeId === 0) continue;
      const { matchedCSSRules = [] } = await this.#session.send('CSS.getMatchedStylesForNode', {
        nodeId,
      });
      for (const { rule } of [...matchedCSSRules].reverse()) {
        const { styleSheetId, style } = rule;
        if (rule.origin !== 'regular' || styleSheetId === undefined) continue;
        if (style.range === undefined || style.cssText === undefined) continue;
        for (const declaration of [...style.cssProperties].reverse()) {
          const { range } = declaration;
          if (range === undefined || declaration.disabled === true) continue;
          if (declaration.parsedOk === false || !PROPERTIES.has(declaration.name)) continue;
          if (!CANDIDATE_VALUE.test(declaration.value)) continue;
          const key = `${styleSheetId}:${range.startLine}:${range.startColumn}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const header = this.#sheets.get(styleSheetId);
          out.push({
            owner,
            styleSheetId,
            selector: rule.selectorList.text,
            property: declaration.name,
            value: declaration.value,
            source: sourceName(header?.sourceURL ?? ''),
            line: (header?.startLine ?? 0) + range.startLine + 1,
            styleText: style.cssText,
            styleRange: style.range,
            range,
          });
          if (out.length === MAX_CANDIDATES) return out;
        }
      }
    }
    return out;
  }

  /**
   * The collected descendants of a `clipped-content` failure's element whose boxes reach at least
   * 1 px past its padding box on the clipped axis, in document order.
   */
  async #pastTheEdge(failure: Failure, snap: Snapshot): Promise<string[]> {
    const sel = failure.elements[0] ?? '';
    const index = snap.els.findIndex((e) => e.sel === sel);
    if (index < 0) return [];
    const axis = failure.id.endsWith('#y') ? 'y' : 'x';
    const edge = await this.#page.evaluate(
      ([selector, onX]) => {
        const el = document.querySelector(selector);
        if (el === null) return null;
        const box = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return onX
          ? box.right - Number.parseFloat(style.borderRightWidth) + window.scrollX
          : box.bottom - Number.parseFloat(style.borderBottomWidth) + window.scrollY;
      },
      [sel, axis === 'x'] as const,
    );
    if (edge === null) return [];
    const inside = new Set([index]);
    const out: string[] = [];
    for (let i = index + 1; i < snap.els.length; i++) {
      const e = snap.els[i];
      if (e === undefined || !inside.has(e.parent)) continue;
      inside.add(i);
      if (!visible(e) || e.position === 'fixed') continue;
      if (atLeast1((axis === 'x' ? right(e) : bottom(e)) - edge)) out.push(e.sel);
    }
    return out;
  }
}
