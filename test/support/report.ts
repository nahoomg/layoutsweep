import { toReport } from '../../src/report/json.js';
import type { RunResult } from '../../src/sweep.js';
import type {
  Culprit,
  CulpritResult,
  Failure,
  FailureType,
  PageResult,
  Range,
  Report,
} from '../../src/types.js';

/** The sweep options of the sample run: SPEC §4.1's defaults. */
export const SAMPLE_OPTIONS = { min: 320, max: 1440, step: 16, height: 900 };

/** A confirmed failure with its ID built from its type and elements. */
export function failure(
  type: FailureType,
  elements: string[],
  ranges: Range[],
  detail: string,
  more: Partial<Failure> = {},
): Failure {
  return {
    id: `${type}@${elements.join(' | ')}`,
    type,
    elements,
    ranges,
    detail,
    confirmed: true,
    status: null,
    culprits: [],
    note: null,
    screenshot: null,
    ...more,
  };
}

function culprit(
  selector: string,
  property: string,
  value: string,
  line: number,
  result: CulpritResult,
): Culprit {
  return { selector, property, value, source: 'demo.html', line, result };
}

/** The demo fixture's page as a Chromium run records it, with an HTML report (SPEC §12.2, §12.3). */
function demoPage(): PageResult {
  const teaser = 'section:nth-of-type(11) > div.teaser';
  const btn = 'section:nth-of-type(6) > div.btn';
  const logo = 'section.toolbar:nth-of-type(3) > div.logo:nth-of-type(1)';
  const search = 'section.toolbar:nth-of-type(3) > div.search:nth-of-type(2)';
  const sidebar = 'section.layout:nth-of-type(2) > div.sidebar:nth-of-type(1)';
  return {
    url: 'file:///work/fixtures/demo.html',
    path: null,
    breakpoints: [768, 769],
    widths_checked: 116,
    warnings: [],
    error: null,
    failures: [
      failure('clipped-content', [teaser], [[320, 599]], '10 px of content hidden at the bottom', {
        id: `clipped-content@${teaser}#y`,
        culprits: [
          culprit('.teaser', 'height', '40px', 56, 'confirmed'),
          culprit('.teaser', 'width', '50%', 56, 'confirmed'),
          culprit('.chips > span', 'height', '25px', 58, 'not-the-cause'),
          culprit('.chips > span', 'flex', '0 0 150px', 58, 'not-the-cause'),
        ],
        screenshot: 'shots/01-clipped-content.png',
      }),
      failure('clipped-content', [btn], [[320, 796]], '60.5 px of content hidden at the right', {
        id: `clipped-content@${btn}#x`,
        culprits: [
          culprit('.btn', 'height', '30px', 41, 'not-the-cause'),
          culprit('.btn', 'white-space', 'nowrap', 41, 'not-the-cause'),
          culprit('.btn', 'width', '25%', 41, 'confirmed'),
          culprit('.btn .label', 'width', '200px', 42, 'confirmed'),
        ],
        screenshot: 'shots/02-clipped-content.png',
      }),
      failure('collision', [logo, search], [[320, 419]], 'overlap of 51 × 40 px', {
        culprits: [
          culprit('.logo', 'height', '40px', 27, 'not-the-cause'),
          culprit('.logo', 'width', '200px', 27, 'not-the-cause'),
          culprit('.search', 'height', '40px', 28, 'not-the-cause'),
          culprit('.search', 'width', '220px', 28, 'not-the-cause'),
        ],
        screenshot: 'shots/03-collision.png',
      }),
      failure(
        'viewport-protrusion',
        ['section:nth-of-type(1) > div.promo'],
        [[320, 399]],
        'right edge at 400 px in a 359 px viewport',
        {
          culprits: [
            culprit('.promo', 'height', '40px', 13, 'not-the-cause'),
            culprit('.promo', 'min-width', '400px', 13, 'confirmed'),
            culprit('.promo', 'width', '100%', 13, 'not-the-cause'),
          ],
          screenshot: 'shots/04-viewport-protrusion.png',
        },
      ),
      failure(
        'wrapping',
        ['section:nth-of-type(4) > nav.nav > a:nth-of-type(4)'],
        [[540, 719]],
        'rows 3+1',
        { screenshot: 'shots/05-wrapping.png' },
      ),
      failure(
        'element-protrusion',
        [`${sidebar} > div.badge-table`],
        [[768, 956]],
        `out of ${sidebar} by 24.5 px`,
        {
          culprits: [
            culprit('.badge-table', 'height', '30px', 18, 'not-the-cause'),
            culprit('.badge-table', 'width', '240px', 18, 'confirmed'),
          ],
          screenshot: 'shots/06-element-protrusion.png',
        },
      ),
      failure(
        'small-range',
        ['section.grid:nth-of-type(5)'],
        [[768, 768]],
        'rows 2+1, between 1+1+1 and 3',
        {
          note: 'no rule applies at 768: `(max-width: 767px)` ends at 767 and `(min-width: 769px)` starts at 769',
          screenshot: 'shots/07-small-range.png',
        },
      ),
    ],
    resize_only: [],
  };
}

/**
 * A run over three pages: the demo fixture, a page with only a resize-only failure and a warning,
 * and a page that didn't load. Every report format is checked against it (SPEC §9.1).
 */
export function sampleRun(): RunResult {
  return {
    browser: { name: 'chromium', version: '160.0.8195.19' },
    pages: [
      demoPage(),
      {
        url: 'https://shop.example/pricing',
        path: null,
        breakpoints: [600, 601, 1024, 1025],
        widths_checked: 81,
        warnings: ['the page has more than 20000 elements; only the first 20000 were checked'],
        error: null,
        failures: [],
        resize_only: [
          failure(
            'viewport-protrusion',
            ['body > div#chat'],
            [[320, 355]],
            'right edge at 380 px in a 337 px viewport',
            { confirmed: false },
          ),
        ],
      },
      {
        url: 'https://shop.example/missing',
        path: null,
        breakpoints: [],
        widths_checked: 0,
        warnings: [],
        error: "couldn't load https://shop.example/missing: HTTP 404",
        failures: [],
        resize_only: [],
      },
    ],
    seconds: 10.7,
    shots: [],
  };
}

/** The sample run's report, made by tool version 1.0.0. */
export function sampleReport(): Report {
  return toReport(sampleRun(), SAMPLE_OPTIONS, '1.0.0');
}

/** Words no report may contain, in any format (AC6.6). */
export const FORBIDDEN_WORDS = [
  'pixel-perfect',
  'fully responsive',
  'no layout bugs',
  'verified',
  'guaranteed',
];

/** The forbidden words a report contains, ignoring case. */
export function forbiddenWordsIn(text: string): string[] {
  const lower = text.toLowerCase();
  return FORBIDDEN_WORDS.filter((word) => lower.includes(word));
}

/** Removes ANSI colour codes. */
export function stripAnsi(text: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the escape character is the point
  return text.replace(/\x1b\[\d+m/g, '');
}
