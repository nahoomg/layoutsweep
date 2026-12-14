import { performance } from 'node:perf_hooks';
import type { Browser, Page } from 'playwright';
import { breakpointsOf, queryRangesOf, readMediaTexts, sampledWidths } from './breakpoints.js';
import {
  firstLine,
  type LoadOptions,
  launchBrowser,
  newContext,
  openPage,
  resize,
} from './browser.js';
import { collect } from './collect.js';
import { CULPRIT_TYPES, CulpritSession, smallRangeNote } from './culprit.js';
import { arrangements, detect, type Finding, References, visible } from './detect.js';
import { EnvironmentError, UsageError } from './errors.js';
import { exactRanges, middle, type SmallRange, smallRanges, subtractRanges } from './ranges.js';
import { type Outline, screenshot } from './shots.js';
import type {
  BrowserName,
  CollectArgs,
  CulpritResult,
  Failure,
  PageResult,
  Range,
  Snapshot,
} from './types.js';

/** The most elements the collector records (AC1.6). */
export const ELEMENT_LIMIT = 20_000;

/** The defaults of SPEC §4.1. */
export const DEFAULTS = {
  min: 320,
  max: 1440,
  step: 16,
  height: 900,
  wait: 'load',
  settle: 500,
  timeout: 30,
  concurrency: 2,
} as const;

/** How one page is swept, with every default filled in. */
export interface PageOptions {
  min: number;
  max: number;
  step: number;
  height: number;
  ignore: string[];
  /** Find and prove culprits (Chromium only). */
  culprits: boolean;
  /** Progress lines for `-v`. They never contain cookie or header values. */
  log?: (line: string) => void;
}

/** How a run launches its browser and loads its pages, with every default filled in. */
export interface RunOptions extends PageOptions {
  browser: BrowserName;
  channel?: string;
  load: LoadOptions;
  cookies: Record<string, string>;
  headers: Record<string, string>;
  concurrency: number;
  /** Take a screenshot of each confirmed failure (for the HTML report). */
  screenshots?: boolean;
}

/** A run of `check`: the browser, one result per page in command-line order, and the time. */
export interface RunResult {
  browser: { name: BrowserName; version: string };
  pages: PageResult[];
  seconds: number;
  /** The screenshots, in report order: each failure's `screenshot` names its path. */
  shots: Shot[];
}

/** A failure's screenshot: its path inside the HTML report's directory, and the PNG. */
export interface Shot {
  path: string;
  png: Buffer;
}

/** What sweeping one loaded page finds. */
export interface LoadedSweep {
  breakpoints: number[];
  widthsChecked: number;
  warnings: string[];
  failures: Failure[];
  resizeOnly: Failure[];
}

/** Collects one width again for confirmation: on a fresh load, or after a resize round trip. */
export type Recollect = (width: number) => Promise<Snapshot>;

/** How a sweep finds culprits: a CDP session on the swept page, or why it can't (AC4.5). */
export type Culprits = { session: CulpritSession } | { skipped: string };

/** Why a run has no culprits, or null when it can find them (AC4.5). */
export function culpritsSkipped(culprits: boolean, browser: BrowserName): string | null {
  if (!culprits) return 'turned off (--no-culprits)';
  if (browser !== 'chromium') return `they need Chromium, and this run used ${browser}`;
  return null;
}

/** Runs the collector in the page. An `--ignore` selector the browser can't parse is a usage error. */
export async function runCollector(page: Page, args: CollectArgs): Promise<Snapshot> {
  try {
    return await page.evaluate(collect, args);
  } catch (error) {
    const invalid = /invalid selector: ([^\n]*)/.exec(error instanceof Error ? error.message : '');
    if (invalid !== null) throw new UsageError(`--ignore: invalid selector: ${invalid[1]}`);
    throw error;
  }
}

/** Resizes the page, waits two animation frames, and collects (SPEC §6.1 step 5). */
export async function collectAt(
  page: Page,
  width: number,
  height: number,
  args: CollectArgs,
): Promise<Snapshot> {
  await resize(page, width, height);
  return await runCollector(page, args);
}

/**
 * Collects each width at most once per page load (AC1.5). The sweep's sampling, bisection and
 * small-range scan all go through one sampler; culprit checks and confirmation collect on their own.
 */
export class Sampler {
  readonly #page: Page;
  readonly #height: number;
  readonly #args: CollectArgs;
  readonly #onRender: ((width: number) => void) | undefined;
  readonly #cache = new Map<number, Snapshot>();
  #renders = 0;

  constructor(page: Page, height: number, args: CollectArgs, onRender?: (width: number) => void) {
    this.#page = page;
    this.#height = height;
    this.#args = args;
    this.#onRender = onRender;
  }

  /** The snapshot at a width, collected on first use. */
  async at(width: number): Promise<Snapshot> {
    const cached = this.#cache.get(width);
    if (cached !== undefined) return cached;
    const snapshot = await collectAt(this.#page, width, this.#height, this.#args);
    this.#renders++;
    this.#onRender?.(width);
    this.#cache.set(width, snapshot);
    return snapshot;
  }

  /** How many widths were collected. */
  get renders(): number {
    return this.#renders;
  }
}

/** Compares IDs the same way everywhere, so every list sorts the same in every run. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Report order (SPEC §4.4): by first width, then ID. */
export function compareFailures(a: Failure, b: Failure): number {
  return (a.ranges[0]?.[0] ?? 0) - (b.ranges[0]?.[0] ?? 0) || compareText(a.id, b.id);
}

/** The selector of the collected parent of the element with selector `sel`. */
function containerOf(snap: Snapshot, sel: string): string | undefined {
  const e = snap.els.find((r) => r.sel === sel);
  return e === undefined || e.parent < 0 ? undefined : snap.els[e.parent]?.sel;
}

function newFailure(
  finding: Pick<Finding, 'id' | 'type' | 'elements' | 'detail'>,
  ranges: Range[],
): Failure {
  return {
    id: finding.id,
    type: finding.type,
    elements: finding.elements,
    ranges,
    detail: finding.detail,
    confirmed: false,
    status: null,
    culprits: [],
    note: null,
    screenshot: null,
  };
}

/**
 * Sweeps a loaded page (SPEC §5 steps 3 and 4): breakpoints and sampled widths, the reference at
 * `max` and every sampled width, detection, exact ranges, the small-range scan with its
 * `wrapping` suppression, details at each failure's middle width, confirmation through
 * `recollect`, then culprits through `culprits` and, when `shots` is given, a screenshot of each
 * confirmed failure, both at the failure's middle width.
 */
export async function sweepLoadedPage(
  page: Page,
  options: PageOptions,
  recollect: Recollect,
  culprits: Culprits,
  shots?: Map<Failure, Buffer>,
): Promise<LoadedSweep> {
  const log = options.log ?? (() => undefined);
  const args: CollectArgs = { ignore: options.ignore, limit: ELEMENT_LIMIT };
  const media = await readMediaTexts(page);
  const warnings = [...media.warnings];
  const breakpoints = breakpointsOf(media.texts, options.min, options.max);
  const widths = sampledWidths(options.min, options.max, options.step, breakpoints);
  log(`breakpoints: ${breakpoints.join(', ') || 'none'}; ${widths.length} sampled widths`);

  const sampler = new Sampler(page, options.height, args, (w) => log(`render ${w}`));
  const sampled = new Map<number, Snapshot>();
  // The reference layout at max first, then every sampled width from narrow to wide.
  for (const w of [options.max, ...widths]) sampled.set(w, await sampler.at(w));
  if ([...sampled.values()].some((s) => s.truncated)) {
    warnings.push(
      `the page has more than ${ELEMENT_LIMIT} elements; only the first ${ELEMENT_LIMIT} were checked`,
    );
  }
  const refs = new References(sampled);

  const found = new Map<number, Finding[]>();
  const findingsAt = async (w: number): Promise<Finding[]> => {
    let list = found.get(w);
    if (list === undefined) {
      list = detect(await sampler.at(w), refs);
      found.set(w, list);
    }
    return list;
  };

  // Every failure seen at a sampled width, with its exact ranges.
  const first = new Map<string, Finding>();
  for (const w of widths) {
    for (const f of await findingsAt(w)) if (!first.has(f.id)) first.set(f.id, f);
  }
  const ranges = await exactRanges(
    widths,
    [...first.keys()],
    async (w) => new Set((await findingsAt(w)).map((f) => f.id)),
    (id, w, present) => log(`bisect ${id} at ${w}: ${present ? 'present' : 'absent'}`),
  );

  // Layouts that last at most 4 px next to a breakpoint, by container.
  const small = await smallRanges(breakpoints, options.min, options.max, async (w) =>
    arrangements(await sampler.at(w)),
  );
  const smallByContainer = new Map<string, SmallRange[]>();
  for (const s of small) {
    const list = smallByContainer.get(s.container);
    if (list === undefined) smallByContainer.set(s.container, [s]);
    else list.push(s);
  }

  const failures: Failure[] = [];
  // The width where each failure's detail, culprits and screenshot are taken: its first range's
  // middle, or that range's first width when the failure isn't present at the middle.
  const checkAt = new Map<Failure, number>();
  for (const [id, idRanges] of ranges) {
    const finding = first.get(id);
    const start = idRanges[0];
    if (finding === undefined || start === undefined) continue;
    let kept = idRanges;
    // A container with a small-range failure at a width doesn't also wrap there (AC2.4).
    if (finding.type === 'wrapping') {
      const container = containerOf(await sampler.at(start[0]), finding.elements[0] ?? '');
      const cut = container === undefined ? undefined : smallByContainer.get(container);
      if (cut !== undefined) {
        kept = subtractRanges(
          idRanges,
          cut.map((s) => s.range),
        );
      }
      if (kept.length === 0) continue;
    }
    const firstRange = kept[0] ?? start;
    const atMiddle = (await findingsAt(middle(firstRange))).find((f) => f.id === id);
    const atStart = (await findingsAt(firstRange[0])).find((f) => f.id === id);
    const failure = newFailure(atMiddle ?? atStart ?? finding, kept);
    checkAt.set(failure, atMiddle === undefined ? firstRange[0] : middle(firstRange));
    failures.push(failure);
  }
  for (const [container, list] of smallByContainer) {
    const head = list[0];
    if (head === undefined) continue;
    const failure = newFailure(
      {
        id: `small-range@${container}`,
        type: 'small-range',
        elements: [container],
        detail: `rows ${head.arrangement}, between ${head.before} and ${head.after}`,
      },
      list.map((s) => s.range),
    );
    checkAt.set(failure, middle(head.range));
    failures.push(failure);
  }
  failures.sort(compareFailures);

  // Confirmation (SPEC §6.7): one recollection per distinct middle width.
  const again = new Map<number, Snapshot>();
  for (const failure of failures) {
    for (const range of failure.ranges) {
      const w = middle(range);
      let snap = again.get(w);
      if (snap === undefined) {
        snap = await recollect(w);
        again.set(w, snap);
      }
      const container = failure.elements[0] ?? '';
      const expected = smallByContainer.get(container)?.find((s) => s.range[0] === range[0]);
      const present =
        failure.type === 'small-range'
          ? arrangements(snap).get(container) === expected?.arrangement
          : detect(snap, refs).some((f) => f.id === failure.id);
      log(`confirm ${failure.id} at ${w}: ${present ? 'reproduced' : "didn't reproduce"}`);
      if (present) {
        failure.confirmed = true;
        break;
      }
    }
  }

  // Culprits and screenshots at each confirmed failure's middle width (SPEC §6.8, §6.9).
  const confirmed = failures.filter((f) => f.confirmed);
  const session = 'session' in culprits ? culprits.session : undefined;
  if ('skipped' in culprits && confirmed.length > 0) {
    warnings.push(`culprits skipped: ${culprits.skipped}`);
  }
  const queries = queryRangesOf(media.texts);
  const proving: Proving | undefined =
    session === undefined ? undefined : { page, session, args, refs, warnings, log };
  for (const failure of confirmed) {
    const range = failure.ranges[0];
    if (range === undefined) continue;
    if (proving !== undefined && failure.type === 'small-range') {
      failure.note = smallRangeNote(range, queries);
    }
    const prove =
      proving !== undefined && CULPRIT_TYPES.has(failure.type) && proving.stopped !== true;
    if (!prove && shots === undefined) continue;
    const w = checkAt.get(failure) ?? middle(range);
    await resize(page, w, options.height);
    const snap = await sampler.at(w);
    if (prove) await explain(proving, failure, snap, w);
    if (shots !== undefined) {
      const png = await screenshot(page, outlinesOf(failure, snap));
      if (png !== null) shots.set(failure, png);
    }
  }

  return {
    breakpoints,
    widthsChecked: sampler.renders,
    warnings,
    failures: confirmed,
    resizeOnly: failures.filter((f) => !f.confirmed),
  };
}

/** What a failure's screenshot outlines: its elements, and an `element-protrusion`'s parent. */
function outlinesOf(failure: Failure, snap: Snapshot): Outline[] {
  const outlines: Outline[] = failure.elements.map((sel) => ({ sel, color: 'red' }));
  if (failure.type === 'element-protrusion') {
    const parent = containerOf(snap, failure.elements[0] ?? '');
    if (parent !== undefined) outlines.push({ sel: parent, color: 'blue' });
  }
  return outlines;
}

/** What proving culprits on one swept page needs, and whether an error stopped it. */
interface Proving {
  page: Page;
  session: CulpritSession;
  args: CollectArgs;
  refs: References;
  warnings: string[];
  log: (line: string) => void;
  stopped?: boolean;
}

/**
 * Proves each candidate of a confirmed failure at width `w` and records its culprits, sorted by
 * source line (SPEC §6.8, §4.4). `snap` is the sweep's snapshot at `w`.
 */
async function explain(
  proving: Proving,
  failure: Failure,
  snap: Snapshot,
  w: number,
): Promise<void> {
  const { page, session, args, refs, warnings, log } = proving;
  const present = async (owner: string): Promise<boolean> => {
    const now = await runCollector(page, args);
    if (detect(now, refs).some((f) => f.id === failure.id)) return true;
    // Hiding an element doesn't fix its failure (ADR 0005).
    return [...failure.elements, owner].some((sel) => {
      const e = now.els.find((r) => r.sel === sel);
      return e === undefined || !visible(e);
    });
  };
  let absent = false;
  for (const candidate of await session.candidates(failure, snap)) {
    const shown = `${candidate.selector} { ${candidate.property}: ${candidate.value} } (${candidate.source}:${candidate.line})`;
    let result: CulpritResult = 'inconclusive';
    if (!absent && proving.stopped !== true) {
      try {
        const proof = await session.prove(candidate, () => present(candidate.owner));
        if (proof === 'absent') {
          absent = true;
          warnings.push(
            `stopped checking culprits of ${failure.id}: it wasn't present at ${w} px before ${shown} was switched off`,
          );
        } else {
          result = proof;
          if (proof === 'inconclusive') {
            warnings.push(
              `${failure.id} didn't come back after ${shown} was restored, so that culprit is inconclusive`,
            );
          }
        }
      } catch (error) {
        // After a failed edit or restore the page's styles are unknown: check nothing more on it.
        proving.stopped = true;
        warnings.push(`stopped checking culprits on this page: ${shown}: ${firstLine(error)}`);
      }
    }
    log(`culprit ${failure.id} at ${w}: ${shown}: ${result}`);
    failure.culprits.push({
      selector: candidate.selector,
      property: candidate.property,
      value: candidate.value,
      source: candidate.source,
      line: candidate.line,
      result,
    });
  }
  failure.culprits.sort((a, b) => compareText(a.source, b.source) || a.line - b.line);
}

/** A page that couldn't be swept (SPEC §4.4 `error`). */
function errorResult(url: string, message: string): PageResult {
  return {
    url,
    path: null,
    breakpoints: [],
    widths_checked: 0,
    warnings: [],
    error: message,
    failures: [],
    resize_only: [],
  };
}

/**
 * Sweeps one URL in its own context (SPEC §5 step 2): loads it at `max`, sweeps it, and confirms
 * each failure on a fresh load in the same context. A page that fails to load gets an `error`.
 * When `shots` is given, each confirmed failure's screenshot goes into it.
 */
export async function sweepTarget(
  browser: Browser,
  url: string,
  options: RunOptions,
  shots?: Map<Failure, Buffer>,
): Promise<PageResult> {
  const log = options.log;
  const labelled: RunOptions = { ...options };
  if (log !== undefined) labelled.log = (line) => log(`${url}: ${line}`);
  const size = { width: options.max, height: options.height };
  const context = await newContext(browser, {
    ...size,
    headers: options.headers,
    cookies: options.cookies,
    urls: [url],
  });
  try {
    const skipped = culpritsSkipped(options.culprits, options.browser);
    let culprits: Culprits = { skipped: skipped ?? 'no CDP session' };
    // The session's DOM and CSS domains go on before the page navigates (SPEC §6.8).
    const attach =
      skipped === null
        ? async (p: Page): Promise<void> => {
            culprits = { session: await CulpritSession.attach(p) };
          }
        : undefined;
    const page = await openPage(context, url, size, options.load, attach);
    const args: CollectArgs = { ignore: options.ignore, limit: ELEMENT_LIMIT };
    const fresh: Recollect = async (width) => {
      const loaded = await openPage(context, url, { width, height: options.height }, options.load);
      try {
        return await runCollector(loaded, args);
      } finally {
        await loaded.close();
      }
    };
    const swept = await sweepLoadedPage(page, labelled, fresh, culprits, shots);
    return {
      url,
      path: null,
      breakpoints: swept.breakpoints,
      widths_checked: swept.widthsChecked,
      warnings: swept.warnings,
      error: null,
      failures: swept.failures,
      resize_only: swept.resizeOnly,
    };
  } catch (error) {
    if (error instanceof EnvironmentError) return errorResult(url, error.message);
    throw error;
  } finally {
    await context.close();
  }
}

/**
 * Runs `fn` on every item, at most `limit` at a time, and returns the results in the items'
 * order (AC3.5). After an error no new item starts; the error is thrown once the running ones end.
 */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  let failed = false;
  const worker = async (): Promise<void> => {
    while (!failed && next < items.length) {
      const i = next++;
      try {
        results[i] = await fn(items[i] as T);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker);
  const settled = await Promise.allSettled(workers);
  const rejected = settled.find((s): s is PromiseRejectedResult => s.status === 'rejected');
  if (rejected !== undefined) throw rejected.reason;
  return results;
}

/** Sweeps every URL in `browser`, `concurrency` pages at a time, in command-line order (AC3.5). */
export function sweepTargets(
  browser: Browser,
  urls: readonly string[],
  options: RunOptions,
  shots?: Map<Failure, Buffer>,
): Promise<PageResult[]> {
  return mapLimit(urls, options.concurrency, (url) => sweepTarget(browser, url, options, shots));
}

/**
 * Names each screenshot `shots/NN-<type>.png`, numbered in report order across all pages
 * (SPEC §6.9), and sets each failure's `screenshot` to its path.
 */
export function numberShots(pages: readonly PageResult[], shots: Map<Failure, Buffer>): Shot[] {
  const out: Shot[] = [];
  for (const page of pages) {
    for (const failure of page.failures) {
      const png = shots.get(failure);
      if (png === undefined) continue;
      const path = `shots/${String(out.length + 1).padStart(2, '0')}-${failure.type}.png`;
      failure.screenshot = path;
      out.push({ path, png });
    }
  }
  return out;
}

/**
 * Launches the browser once and sweeps every URL, `concurrency` pages at a time (SPEC §5).
 * `arrange` turns the swept pages, in URL order, into the report's pages before the screenshots
 * are numbered; `diff` pairs base and head pages with it.
 */
export async function runSweep(
  urls: readonly string[],
  options: RunOptions,
  arrange: (pages: PageResult[]) => PageResult[] = (pages) => pages,
): Promise<RunResult> {
  const started = performance.now();
  const browser = await launchBrowser(options.browser, options.channel);
  try {
    const shots = options.screenshots === true ? new Map<Failure, Buffer>() : undefined;
    const pages = arrange(await sweepTargets(browser, urls, options, shots));
    return {
      browser: { name: options.browser, version: browser.version() },
      pages,
      seconds: Math.round((performance.now() - started) / 100) / 10,
      shots: shots === undefined ? [] : numberShots(pages, shots),
    };
  } finally {
    await browser.close();
  }
}
