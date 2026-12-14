/** The browser engines layoutsweep can drive (SPEC §6.2). */
export type BrowserName = 'chromium' | 'firefox' | 'webkit';

/** The six failure types (SPEC §4.3). */
export type FailureType =
  | 'viewport-protrusion'
  | 'element-protrusion'
  | 'collision'
  | 'wrapping'
  | 'small-range'
  | 'clipped-content';

/** What the collector records for one element (SPEC §6.4). Boxes are in document coordinates. */
export interface ElementRecord {
  /** The element's selector (SPEC §6.4). */
  sel: string;
  /** The index of the nearest collected ancestor, or -1. */
  parent: number;
  x: number;
  y: number;
  w: number;
  h: number;
  display: string;
  visibility: string;
  position: string;
  /** The computed opacity times the collected ancestors' opacities. */
  opacity: number;
  overflowX: string;
  overflowY: string;
  textOverflow: string;
  /** The computed `-webkit-line-clamp`. */
  lineClamp: string;
  /** The computed legacy `clip`. */
  clip: string;
  /** How far the content reaches past the padding box on the right, when the x axis hides overflow. */
  clipOverX: number;
  /** How far the content reaches past the padding box at the bottom, when the y axis hides overflow. */
  clipOverY: number;
}

/** What the collector returns at one width (SPEC §6.4). */
export interface Snapshot {
  /** `document.documentElement.clientWidth`: the viewport width used everywhere. */
  vw: number;
  /** `document.documentElement.scrollWidth`. */
  sw: number;
  els: ElementRecord[];
  /** True when the element limit cut the walk short. */
  truncated: boolean;
}

/** The collector's arguments. */
export interface CollectArgs {
  /** Selectors of elements to skip, with everything inside them. */
  ignore: string[];
  /** The most elements to record. */
  limit: number;
}

/** An inclusive range of widths, `[first, last]`. */
export type Range = [number, number];

/** The outcome of switching a candidate declaration off (SPEC §6.8). */
export type CulpritResult = 'confirmed' | 'not-the-cause' | 'inconclusive';

/** A CSS declaration checked as the cause of a failure (SPEC §4.4). */
export interface Culprit {
  selector: string;
  property: string;
  value: string;
  /** The stylesheet's file name for files, or its URL. */
  source: string;
  /** 1-based. */
  line: number;
  result: CulpritResult;
}

/** A failure's status in `diff` mode (SPEC §6.10). */
export type DiffStatus = 'new' | 'existing' | 'fixed';

/** One detector finding with its exact ranges (SPEC §4.4). */
export interface Failure {
  /** `<type>@<selectors joined by " | ">`, plus `#x` or `#y` for clipped content. */
  id: string;
  type: FailureType;
  elements: string[];
  ranges: Range[];
  /** Measured at the middle width of the first range. */
  detail: string;
  /** True when it reproduced on a fresh load (SPEC §6.7). */
  confirmed: boolean;
  status: DiffStatus | null;
  culprits: Culprit[];
  /** An explanation that isn't a declaration: the media queries around a small-range gap. */
  note: string | null;
  /** The PNG's path inside the HTML report's directory, or null. */
  screenshot: string | null;
}

/** The result for one swept page (SPEC §4.4). */
export interface PageResult {
  url: string;
  /** The path swept on both sites, in `diff` mode; otherwise null. */
  path: string | null;
  breakpoints: number[];
  widths_checked: number;
  warnings: string[];
  /** Why the page couldn't be swept, or null. */
  error: string | null;
  /** Confirmed failures (and, in `diff` mode, fixed ones from the base site). */
  failures: Failure[];
  /** Failures that didn't reproduce on a fresh load. */
  resize_only: Failure[];
}

/** The overall result: `failures` or `no-failures` for `check`, the `new-` forms for `diff`. */
export type Verdict = 'failures' | 'no-failures' | 'new-failures' | 'no-new-failures';

/** The JSON report (SPEC §4.4), which every other format is rendered from. */
export interface Report {
  schema: 1;
  tool: { name: 'layoutsweep'; version: string };
  browser: { name: BrowserName; version: string };
  options: { min: number; max: number; step: number; height: number };
  seconds: number;
  verdict: Verdict;
  counts: { pages: number; failures: number; resize_only: number };
  pages: PageResult[];
}

/** Options for `sweepPage` and `sweepUrl` (SPEC §4.2). */
export interface SweepOptions {
  /** The narrowest width, default 320. */
  min?: number;
  /** The widest width, default 1440. */
  max?: number;
  /** The sampling step, default 16. */
  step?: number;
  /** The viewport height, default 900 (for `sweepPage`, the page's current height). */
  height?: number;
  /** Selectors of elements to skip, with everything inside them. */
  ignore?: string[];
  /** Find and prove culprits, default true. Chromium only. */
  culprits?: boolean;
  /** Write one PNG per confirmed failure into this directory. Default: no screenshots. */
  screenshotsDir?: string;
}

/** Extra options for `sweepUrl`, which loads the page itself (SPEC §4.2). */
export interface SweepUrlOptions extends SweepOptions {
  browser?: BrowserName;
  /** A branded Chromium, such as `chrome` or `msedge`. */
  channel?: string;
  /** `load`, `networkidle`, or a selector to wait for. Default `load`. */
  wait?: string;
  /** Milliseconds to wait after loading, default 500. */
  settle?: number;
  /** Seconds before loading gives up, default 30. */
  timeout?: number;
  /** Cookies set for the page's host. */
  cookies?: Record<string, string>;
  /** Headers added to every request. */
  headers?: Record<string, string>;
}
