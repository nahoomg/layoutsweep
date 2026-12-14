import type { Page } from 'playwright';
import { engineOf } from './browser.js';

/** Where one media query applies, in integer widths (SPEC §6.3, AC4.4). */
export interface MediaQueryRange {
  /** The query as its stylesheet wrote it. */
  text: string;
  /** The first width where it applies, or null when it has no lower bound. */
  from: number | null;
  /** The last width where it applies, or null when it has no upper bound. */
  to: number | null;
}

/** What a media text says about widths. */
export interface ParsedMedia {
  /** The first widths at which a query's result changes. */
  breakpoints: number[];
  /** The queries that are plain conjunctions of width conditions, with their ranges. */
  queries: MediaQueryRange[];
}

/** A page's media texts, and the stylesheets that couldn't be read. */
export interface MediaTexts {
  texts: string[];
  warnings: string[];
}

const NUMBER = '[-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[-+]?\\d+)?';
const VALUE = `(${NUMBER}[a-z%]*)`;
const OP = '(<=|>=|<|>|=)';
const FEATURE = new RegExp(`^(min-|max-)?width\\s*:\\s*${VALUE}$`);
const WIDTH_FIRST = new RegExp(`^width\\s*${OP}\\s*${VALUE}$`);
const VALUE_FIRST = new RegExp(`^${VALUE}\\s*${OP}\\s*width$`);
const BETWEEN = new RegExp(`^${VALUE}\\s*${OP}\\s*width\\s*${OP}\\s*${VALUE}$`);
const LENGTH = new RegExp(`^(${NUMBER})(px|em|rem)?$`);

/** A length in CSS pixels: `em` and `rem` count as 16 px, other units aren't widths we read. */
function toPx(value: string): number | null {
  const match = LENGTH.exec(value);
  if (match === null) return null;
  const n = Number(match[1]);
  if (!Number.isFinite(n)) return null;
  const unit = match[2];
  if (unit === undefined) return n === 0 ? 0 : null;
  return unit === 'px' ? n : n * 16;
}

/** `X op width` says the same as `width flip(op) X`. */
function flip(op: string): string {
  return op === '<' ? '>' : op === '>' ? '<' : op === '<=' ? '>=' : op === '>=' ? '<=' : op;
}

/** The widths where `width op X` holds, as integer bounds. */
function bounds(op: string, x: number): { from?: number; to?: number } {
  switch (op) {
    case '>=':
      return { from: Math.ceil(x) };
    case '>':
      return { from: Math.floor(x) + 1 };
    case '<=':
      return { to: Math.floor(x) };
    case '<':
      return { to: Math.ceil(x) - 1 };
    default:
      return { from: Math.ceil(x), to: Math.floor(x) };
  }
}

/** The conditions `width op X` in one parenthesized feature, or none when it isn't about width. */
function conditions(feature: string): [string, number][] {
  const f = feature.trim().replace(/\s+/g, ' ');
  const plain = FEATURE.exec(f);
  if (plain !== null) {
    const op = plain[1] === 'min-' ? '>=' : plain[1] === 'max-' ? '<=' : '=';
    return pairs([op, plain[2]]);
  }
  const widthFirst = WIDTH_FIRST.exec(f);
  if (widthFirst !== null) return pairs([widthFirst[1], widthFirst[2]]);
  const valueFirst = VALUE_FIRST.exec(f);
  if (valueFirst !== null) return pairs([flip(valueFirst[2] ?? ''), valueFirst[1]]);
  const between = BETWEEN.exec(f);
  if (between !== null) {
    const [, a, op1, op2, b] = between;
    const ascending = (op1 === '<' || op1 === '<=') && (op2 === '<' || op2 === '<=');
    const descending = (op1 === '>' || op1 === '>=') && (op2 === '>' || op2 === '>=');
    if (!ascending && !descending) return [];
    return pairs([flip(op1 ?? ''), a], [op2, b]);
  }
  return [];
}

function pairs(...items: [string | undefined, string | undefined][]): [string, number][] {
  const out: [string, number][] = [];
  for (const [op, value] of items) {
    const px = value === undefined ? null : toPx(value);
    if (op !== undefined && px !== null) out.push([op, px]);
  }
  return out;
}

/** Splits a media query list at its top-level commas. */
function splitQueries(text: string): string[] {
  const queries: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '(') depth++;
    else if (c === ')') depth = Math.max(0, depth - 1);
    else if (c === ',' && depth === 0) {
      queries.push(text.slice(start, i));
      start = i + 1;
    }
  }
  queries.push(text.slice(start));
  return queries.map((q) => q.trim()).filter((q) => q !== '');
}

/**
 * Parses one media text (SPEC §6.3): each width condition gives the first integer width where its
 * value changes, and each query made only of width conditions joined by `and` gets its range.
 */
export function parseMediaText(text: string): ParsedMedia {
  const breakpoints: number[] = [];
  const queries: MediaQueryRange[] = [];
  for (const query of splitQueries(text)) {
    const lower = query.toLowerCase();
    let from: number | null = null;
    let to: number | null = null;
    let widthConditions = 0;
    for (const match of lower.matchAll(/\(([^()]*)\)/g)) {
      for (const [op, x] of conditions(match[1] ?? '')) {
        const b = bounds(op, x);
        widthConditions++;
        if (b.from !== undefined) {
          breakpoints.push(b.from);
          from = from === null ? b.from : Math.max(from, b.from);
        }
        if (b.to !== undefined) {
          breakpoints.push(b.to + 1);
          to = to === null ? b.to : Math.min(to, b.to);
        }
      }
    }
    if (widthConditions > 0 && !/\b(not|or)\b/.test(lower)) queries.push({ text: query, from, to });
  }
  return { breakpoints, queries };
}

/** The breakpoints inside `[min, max]`, sorted and without duplicates (SPEC §6.3). */
export function breakpointsOf(texts: readonly string[], min: number, max: number): number[] {
  const all = new Set<number>();
  for (const text of texts) {
    for (const b of parseMediaText(text).breakpoints) if (b >= min && b <= max) all.add(b);
  }
  return [...all].sort((a, b) => a - b);
}

/** Every query with a width range, from every media text, without duplicates. */
export function queryRangesOf(texts: readonly string[]): MediaQueryRange[] {
  const seen = new Set<string>();
  const out: MediaQueryRange[] = [];
  for (const text of texts) {
    for (const q of parseMediaText(text).queries) {
      const key = `${q.text}|${q.from}|${q.to}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push(q);
      }
    }
  }
  return out;
}

/**
 * The sampled widths (AC1.3): every `step` from `min` to `max`, plus `max`, plus b−1 and b for
 * each breakpoint b in `[min, max]`, all inside `[min, max]`, sorted and without duplicates.
 */
export function sampledWidths(
  min: number,
  max: number,
  step: number,
  breakpoints: readonly number[],
): number[] {
  const widths = new Set<number>([max]);
  for (let w = min; w <= max; w += step) widths.add(w);
  for (const b of breakpoints) {
    if (b < min || b > max) continue;
    if (b - 1 >= min) widths.add(b - 1);
    widths.add(b);
  }
  return [...widths].sort((a, b) => a - b);
}

/**
 * Reads the media texts of a loaded page (SPEC §6.3). Chromium uses CDP `CSS.getMediaQueries`,
 * which includes cross-origin stylesheets. Firefox and WebKit walk the CSSOM and skip
 * cross-origin stylesheets with a warning.
 */
export async function readMediaTexts(page: Page): Promise<MediaTexts> {
  const engine = await engineOf(page);
  if (engine === 'chromium') {
    const session = await page.context().newCDPSession(page);
    try {
      await session.send('DOM.enable');
      await session.send('CSS.enable');
      const { medias } = await session.send('CSS.getMediaQueries');
      return { texts: medias.map((m) => m.text), warnings: [] };
    } finally {
      await session.detach();
    }
  }
  const { texts, blocked } = await page.evaluate(walkStyleSheets);
  return {
    texts,
    warnings: blocked.map(
      (url) =>
        `skipped the media queries of the cross-origin stylesheet ${url}: ${engine} can't read them`,
    ),
  };
}

/** The in-page CSSOM walk. It runs in the page, so it's self-contained. */
function walkStyleSheets(): { texts: string[]; blocked: string[] } {
  const texts: string[] = [];
  const blocked: string[] = [];
  const seen = new Set<CSSStyleSheet>();
  const walkRules = (rules: CSSRuleList): void => {
    for (const rule of rules) {
      if (rule instanceof CSSImportRule) {
        if (rule.media.mediaText !== '') texts.push(rule.media.mediaText);
        if (rule.styleSheet !== null) walkSheet(rule.styleSheet);
        continue;
      }
      if (rule instanceof CSSMediaRule) texts.push(rule.media.mediaText);
      if ('cssRules' in rule && rule.cssRules instanceof CSSRuleList) walkRules(rule.cssRules);
    }
  };
  const walkSheet = (sheet: CSSStyleSheet): void => {
    if (seen.has(sheet)) return;
    seen.add(sheet);
    if (sheet.media.mediaText !== '') texts.push(sheet.media.mediaText);
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      blocked.push(sheet.href ?? 'an inline stylesheet');
      return;
    }
    walkRules(rules);
  };
  for (const sheet of document.styleSheets) walkSheet(sheet);
  for (const sheet of document.adoptedStyleSheets) walkSheet(sheet);
  return { texts, blocked };
}
