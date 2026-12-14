# layoutsweep

Find the exact viewport widths where a responsive layout breaks, and the CSS behind each failure.

You check a page at 375, 768 and 1280 px and ship it. The failures hide in between: a button that
clips its label from 320 to 796 px, a badge that sticks out of the sidebar from 768 to 956 px, a
grid that falls into a broken shape at exactly 768 px. layoutsweep loads the page in a Playwright
browser and resizes it through every width from 320 to 1440 px. It finds each failure's first and
last width by bisection, checks that it happens on a fresh page load too, names the CSS declaration
behind it and proves it by switching it off, and saves a screenshot with the failing elements
outlined.

It's one npm package with three front ends: a CLI, a library for Playwright tests, and a GitHub
Action that comments on pull requests.

<!-- Phase 8 puts a 30-second GIF of `npx layoutsweep demo` here. -->

> **Status:** pre-release. The npm package and the Action's `v1` tag come with v1.0.0. Until then,
> run it from a clone: `pnpm install && pnpm exec playwright install chromium && pnpm build`, then
> `node dist/cli.js <command>` wherever this page says `npx layoutsweep <command>`.

## Try it in 30 seconds

```sh
npm install --save-dev layoutsweep
npx playwright install chromium
npx layoutsweep demo
```

The demo sweeps a small page that ships with the package and looks fine at desktop width:

```text
file:///…/fixtures/demo.html (116 widths checked, 320–1440 px)
  320–599  Clipped (bottom)          section:nth-of-type(11) > div.teaser: 10 px of content hidden at the bottom · culprit demo.html:56 (.teaser { height: 40px }) · culprit demo.html:56 (.teaser { width: 50% })
  320–796  Clipped (right)           section:nth-of-type(6) > div.btn: 60.5 px of content hidden at the right · culprit demo.html:41 (.btn { width: 25% }) · culprit demo.html:42 (.btn .label { width: 200px })
  320–419  Overlap                   section.toolbar:nth-of-type(3) > div.logo:nth-of-type(1) | section.toolbar:nth-of-type(3) > div.search:nth-of-type(2): overlap of 51 × 40 px
  320–399  Sideways scroll           section:nth-of-type(1) > div.promo: right edge at 400 px in a 359 px viewport · culprit demo.html:13 (.promo { min-width: 400px })
  540–719  Wraps alone               section:nth-of-type(4) > nav.nav > a:nth-of-type(4): rows 3+1
  768–956  Sticks out of its parent  section.layout:nth-of-type(2) > div.sidebar:nth-of-type(1) > div.badge-table: out of section.layout:nth-of-type(2) > div.sidebar:nth-of-type(1) by 24.5 px · culprit demo.html:18 (.badge-table { width: 240px })
  768      Layout for 1 px           section.grid:nth-of-type(5): rows 2+1, between 1+1+1 and 3 · no rule applies at 768: `(max-width: 767px)` ends at 767 and `(min-width: 769px)` starts at 769

7 layout failures on 1 page (chromium 160.0.8195.19, 10.3 s)
HTML report: /tmp/layoutsweep-demo-1pQvzL/index.html
```

Seven failures with exact ranges: four with the CSS declarations that cause them, and a layout that
exists only at 768 px, with the two media queries that leave the gap. Open the HTML report for a
bar per failure and its screenshot. The demo exits 0 when it reproduces these results, and 4 when
it doesn't.

## Install

layoutsweep needs Node 22 or later, and a browser installed through Playwright:

```sh
npm install --save-dev layoutsweep
npx playwright install chromium          # on Linux CI: npx playwright install --with-deps chromium
npx playwright install firefox webkit    # only for --browser firefox or webkit
```

A run without its browser exits 3 and prints the exact install command. Browsers belong to a
Playwright version: if your package manager doesn't put `playwright` on the path, install them
with the version that `npx layoutsweep version` prints, as in `npx playwright@1.66.0 install
chromium`.

## Quick start

```sh
npx layoutsweep check https://example.com
npx layoutsweep check ./site/index.html ./site/pricing.html --write html=layout-report
npx layoutsweep check --urls-file urls.txt --json > layout.json
```

Each line of the text report is one failure: its widths, its type, the elements, what was measured
at its middle width, and any confirmed culprit as `file:line`. A failure that showed up while
resizing but not on a fresh load at the same width is listed separately as resize-only, and never
fails a run.

| Option | Default | |
|---|---|---|
| `--min`, `--max` | 320, 1440 | The narrowest and widest widths, in CSS pixels. |
| `--step` | 16 | Sampling step. Widths next to every CSS breakpoint are always added. |
| `--height` | 900 | Viewport height. |
| `--browser` | `chromium` | `chromium`, `firefox` or `webkit`. `--channel chrome` uses an installed Chrome. |
| `--wait`, `--settle` | `load`, 500 | What to wait for after loading (`load`, `networkidle` or a selector), then how many milliseconds. |
| `--timeout` | 30 | Seconds before a page load gives up. |
| `--cookie NAME=VALUE`, `--header "NAME: VALUE"` | | Sent with every request. Their values never appear in any report or log. |
| `--ignore SELECTOR` | | Skips matching elements and everything inside them: cookie banners, chat widgets. Repeatable. |
| `--no-culprits` | | Skips the culprit checks. |
| `--concurrency` | 2 | Pages swept at once. |
| `--fail-on` | `failure` | `failure` exits 1 on any confirmed failure, `never` doesn't. |
| `--json` | | Prints the JSON report instead of the text report. |
| `--write json=PATH`, `html=DIR`, `markdown=PATH` | | Writes reports. Repeatable. |
| `--no-color`, `-v` | | No colour (also with `NO_COLOR`); progress on stderr. |

| Exit code | Meaning |
|---|---|
| 0 | The run completed, and no page failed the `--fail-on` policy. |
| 1 | At least one page did: by default, a confirmed failure (`check`) or a new confirmed failure (`diff`). |
| 2 | Usage error. |
| 3 | A browser isn't installed, a page failed to load (network error, HTTP 400 or more, timeout), or a report couldn't be written. |
| 4 | Internal error, or the demo didn't reproduce. |

The reports: text on stdout; JSON (`"schema": 1`) for scripts; a single-file HTML report with a
bar from `--min` to `--max` per failure, its culprits and its screenshot, which opens from disk
and makes no external request; and Markdown for a pull request comment.

## In CI

The GitHub Action sweeps a site, usually a preview deployment, appends the Markdown report to the
job summary, uploads the HTML report and its screenshots as the `layoutsweep-report` artifact, and
can keep one comment on the pull request up to date:

```yaml
name: layoutsweep
on: pull_request
permissions:
  contents: read
  pull-requests: write
jobs:
  layout:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@<full commit SHA>  # pin, with the version in a comment
      - run: npm ci && npm run build && (npx serve -l 8080 dist &) && sleep 2  # or your preview URL
      - uses: nahoomg/layoutsweep@v1
        with:
          url: http://127.0.0.1:8080
          paths: |
            /
            /pricing
          comment: true
```

| Input | Default | |
|---|---|---|
| `url` | (required) | The site to sweep. |
| `paths` | `/` | Paths on that site, one per line. |
| `base-url` | | Compare with this site (usually production) and report what's new: see below. |
| `fail-on` | `failure`, or `new` with `base-url` | When the job fails. |
| `args` | | More options for layoutsweep, such as `--ignore "#chat"`. |
| `comment` | `false` | Keep one comment on the pull request up to date. |
| `github-token` | `${{ github.token }}` | Used for the comment. |

The output `verdict` is `failures`, `no-failures`, `new-failures`, `no-new-failures`, or `error`.
On pull requests from forks the token is read-only, so the comment is skipped with a warning. The
Action refuses to run on `pull_request_target`, which would run a pull request's code with write
access.

The Action runs on Linux runners. It sets up Node 26 for the rest of the job, builds layoutsweep
from its own source with the pnpm version its `package.json` names (your repository's package
manager setup doesn't matter), and installs Chromium, which takes about a minute before the sweep
starts.

## Only new failures

`diff` sweeps the same paths on two sites with the same options, and sorts each failure into
`new`, `existing` or `fixed`:

```sh
npx layoutsweep diff --base https://example.com --head https://preview.example.com \
  --path / --path /pricing
```

A failure on the head site is `existing` when the base site has the same type on the same elements
over an overlapping range of widths, and `new` otherwise. A base failure with no such match is
`fixed`. `diff` exits 1 only for a new confirmed failure (`--fail-on new`), so a pull request
isn't blocked by failures that are already in production. The Markdown report lists the new
failures and counts the others.

## In a Playwright test

`sweepPage` sweeps a page your test has already set up: logged in, a dialog open, a tab selected.
It never navigates. It confirms each failure by resizing to the widest width and back instead of
reloading, and leaves the viewport as it found it.

```ts
import { expect, test } from '@playwright/test';
import { sweepPage } from 'layoutsweep';

test('the pricing page keeps its layout from 320 to 1440 px', async ({ page }) => {
  await page.goto('/pricing');
  await page.getByRole('tab', { name: 'Yearly' }).click();
  const result = await sweepPage(page, { ignore: ['#cookie-banner'] });
  expect(result.failures.filter((f) => f.confirmed)).toEqual([]);
});
```

`sweepUrl(url, options)` launches a browser, loads the URL, sweeps it and closes the browser. It
throws `EnvironmentError` when the browser isn't installed or the page doesn't load, so a test
can't pass on a page that never loaded. Both take `min`, `max`, `step`, `height`, `ignore`,
`culprits` and `screenshotsDir`; `sweepUrl` also takes `browser`, `channel`, `wait`, `settle`,
`timeout`, `cookies` and `headers`. Both return the page object of the JSON report, and both throw
`UsageError` for invalid options.

## What it finds

Apart from sideways scrolling, each type compares a width with the page's widest layout, so only
what breaks as the viewport narrows is reported. Thresholds are 1 CSS pixel, measured with
`getBoundingClientRect`. These are the demo page's failures, outlined as the HTML report shows
them.

**Sideways scroll** (`viewport-protrusion`). The page scrolls horizontally because an element
passes the right edge of the viewport. Each outermost element past the edge is its own failure.
Here, `.promo { min-width: 400px }` from 320 to 399 px.

![The promo banner outlined in red, wider than the viewport](docs/images/viewport-protrusion.png)

**Sticks out of its parent** (`element-protrusion`). An element that fits inside its parent at the
widest layout now reaches at least 1 px outside it, where the parent doesn't clip. The element is
outlined in red and the parent in blue.

![A badge outlined in red reaching past its sidebar, outlined in blue](docs/images/element-protrusion.png)

**Overlap** (`collision`). Two sibling elements that don't overlap at the widest layout now cover
each other.

![A logo and a search box outlined in red, overlapping](docs/images/collision.png)

**Wraps alone** (`wrapping`). A row of at least three items wraps, and its last row holds a single
item: the navigation link stranded on a line by itself.

![The fourth navigation link outlined in red on a row of its own](docs/images/wrapping.png)

**Clipped** (`clipped-content`). An element with `overflow: hidden` or `clip` hides part of its
content, to the right or at the bottom. Text cut on purpose with `text-overflow: ellipsis` or
`-webkit-line-clamp` doesn't count.

![A button outlined in red, cutting off its label](docs/images/clipped-content.png)

**Layout for N px** (`small-range`). A container's arrangement that lasts at most 4 px next to a
breakpoint, between two other arrangements: usually an off-by-one between media queries, such as
`(max-width: 767px)` and `(min-width: 769px)`, which leaves 768 px with neither rule. layoutsweep
names the two queries.

![A grid outlined in red, laid out as two plus one items at 768 px](docs/images/small-range.png)

## What "no layout failure found" means

A page without findings reports "no layout failure found at N widths". That covers those widths,
at the viewport height used, in the state the page loaded in (or that your test set up). It
doesn't cover other heights, interactions, content behind logins you didn't provide, right-to-left
layouts, the inside of iframes and shadow roots, or visual design such as spacing and alignment.
Culprits are found and proved in Chromium only; in Firefox and WebKit the failures and ranges are
still reported, and the report says why culprits were skipped.

The sweep starts at 320 px because that's the width in WCAG 2.2's Reflow criterion (success
criterion 1.4.10): content should be usable at 320 CSS pixels without scrolling in two
dimensions. Sideways scrolling at 320 px is the kind of failure Reflow is about. A clean run is
evidence about layout at those widths, not a Reflow conformance result: Reflow is about zoom (320
CSS pixels is a 1280 px window at 400%), and it also covers information or functionality that's
lost without any overflow.

## How it works

1. Load the page with animations off, then wait for `--wait`, `--settle` and the page's fonts.
2. Collect every visible element's box and a few computed styles at every `--step` from `--min`
   to `--max`, plus both sides of every CSS breakpoint.
3. Compare each width with the widest layout in which the same elements are visible, with six
   detectors.
4. Find each failure's exact first and last width by bisection.
5. Load the page again at each failure's middle width. A failure that comes back is confirmed;
   one that doesn't is resize-only.
6. In Chromium, read the failing elements' CSS rules through the DevTools protocol, switch each
   candidate declaration off, and keep it as a culprit only when the failure disappears. The
   original rule text is always restored and the failure checked again.
7. Take a screenshot of each confirmed failure with the elements outlined.

layoutsweep changes the page under test in three temporary ways only: the stylesheet that turns
off animations, the outlines it draws for a screenshot (removed right after), and a culprit
check's switched-off declaration (restored right after). It never clicks, types or submits.

## Privacy

- Cookie and header values never appear in reports or logs, not even when the page echoes them in
  an ID or a stylesheet URL: they show as `[redacted]`.
- Screenshots show the page as the browser saw it. When you sweep pages logged in with
  `--cookie` or `--header`, the screenshots can contain private content. Reports stay on disk;
  the Action uploads them only as a workflow artifact, which anyone with read access to the
  repository can download. Don't sweep logged-in pages in the CI of a public repository.

## Limits

layoutsweep doesn't judge visual design, crawl a site, log in, fill forms, check heights other
than `--height`, or fix CSS. Right-to-left layouts and content cut off at the left edge are
candidates for a later version.

## License

MIT
