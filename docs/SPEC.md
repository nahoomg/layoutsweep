# layoutsweep: specification (v1.0.0)

## 1. Summary

layoutsweep answers one question about a web page: at which viewport widths does its layout break, and why? It loads the page in a Playwright browser and resizes it through sampled widths between `--min` and `--max`, adding the widths next to every CSS breakpoint. At each width it collects every visible element's box and a few computed styles. Six detectors compare each width with the page's widest layout and report failures: sideways scrolling, an element sticking out of its parent, overlapping siblings, an item wrapping onto a row by itself, clipped content, and a layout that exists for only a few pixels. Bisection finds the exact first and last width of every failure. layoutsweep confirms each one on a fresh load, names the CSS declaration behind it in Chromium (and proves it by switching it off), and saves a screenshot with the failing elements outlined.

It ships as one npm package, `layoutsweep`, with three front ends: the `layoutsweep` CLI, a library for Playwright tests (`sweepPage`, `sweepUrl`), and a composite GitHub Action in the same repository.

## 2. Problem and user

The user is a front-end developer who checks a responsive page at a few device widths (375, 768, 1280) and ships it. Layout failures hide between those widths: a button that overflows from 320 to 399, a sidebar child that sticks out from 768 to 956, a grid that collapses into a broken shape at exactly 768. Researchers described this class of bug in 2017 as failures that "often occur intermittently at unpredictable and occasionally small ranges of viewport widths", and built a research tool for it, ReDeCheck, that never became a maintained product (docs/RESEARCH.md). Today's tools let a person look at more widths, or compare screenshots against a baseline. Nothing hunts the failures automatically.

layoutsweep turns "looks fine on my phone" into a report. In the demo, a small page that looks fine at desktop width gets seven failures with exact ranges, two of them with the CSS line responsible, and a screenshot of each. One of them exists at exactly one width: 768.

The second user is a reviewer in CI. The Action sweeps a PR's preview URL, compares it with production (`diff` mode), and comments with the new failures only.

## 3. Scope

### 3.1 Terms
- **Width:** a viewport width in CSS pixels. The viewport height is fixed (`--height`, default 900).
- **Snapshot:** what the collector returns at one width: the viewport and scroll widths, and one record per element (§6.4).
- **Reference:** for a set of elements, the snapshot at the widest sampled width where all of them are visible. For most elements that's `--max`, the page's widest layout; for an element that exists only on narrow screens (a menu button, say) it's the widest width where it shows. Most detectors report only relations that hold at the reference and break at a narrower width.
- **Failure:** one detector finding, identified by its type and its element selectors. Its **ranges** are the widths where it holds, as inclusive `[first, last]` pairs.
- **Breakpoint:** a width where a media query's result changes (§6.3).
- **Confirmed:** a failure that reproduces on a fresh page load at its middle width. Others are **resize-only**.
- **Culprit:** a CSS declaration that, when switched off, makes a failure disappear (Chromium only).

### 3.2 MVP features and acceptance criteria

**F1. Loading and sampling** (§6.1–§6.4)
- **AC1.1** Targets are http(s) URLs and local file paths, which load as `file://` URLs. A page that fails to load (a network error, an HTTP status of 400 or more for the main document, or `--timeout`, default 30 s) exits 3 with the reason.
- **AC1.2** Every page gets the setup of §6.1: the viewport height, `reducedMotion: 'reduce'`, the no-animation stylesheet injected before any page script runs, the `--wait` condition, then `document.fonts.ready`. `--cookie` and `--header` apply to the browser context.
- **AC1.3** The sampled widths are every `--step` (default 16) from `--min` (default 320) to `--max` (default 1440), plus `--max`, plus b−1 and b for every breakpoint b in that range.
- **AC1.4** Breakpoints are the first widths at which a media query changes, as §6.3 describes: `min-width: X` gives ⌈X⌉, `max-width: X` gives ⌊X⌋+1, the range syntax works the same way, and `em` and `rem` count as 16 px. In Chromium they come from CDP `CSS.getMediaQueries`, which includes cross-origin stylesheets. In Firefox and WebKit they come from the CSSOM, including nested and imported rules, and cross-origin sheets are skipped with a warning.
- **AC1.5** After each resize, the collector runs only after two animation frames. During the sweep (sampling, bisection and the small-range scan), a width is collected at most once per page load; culprit checks (§6.8) and `sweepPage`'s confirmation (§6.7) collect again by design.
- **AC1.6** The collector skips `head`, `script`, `style`, `template` and `noscript` elements and everything inside an `svg` (the `svg` itself is kept). It stops after 20,000 elements and reports a warning.
- **AC1.7** Selectors follow §6.4 exactly. For the demo fixture, the badge is `section.layout:nth-of-type(2) > div.sidebar:nth-of-type(1) > div.badge-table`.

**F2. Detection** (§6.5)
- **AC2.1** `viewport-protrusion`: the page scrolls sideways (`scrollWidth` of the document minus its `clientWidth` is at least 1), and the reported elements are the outermost visible ones whose right edge passes the viewport by at least 1 px, except those inside an ancestor that clips horizontally and fits the viewport. It doesn't need the reference.
- **AC2.2** `element-protrusion`: a visible element at least 1 px outside its visible parent, on an axis where the parent doesn't clip, while it's inside the parent at the reference. Excluded: `position: fixed` elements, parents with `display: inline` or `contents`, and elements that are viewport offenders at that width.
- **AC2.3** `collision`: two visible siblings that overlap by at least 1 px on both axes, and don't overlap at the reference. Excluded: `position: fixed` elements, and `display: inline` elements, whose box is the union of their lines (ADR 0004).
- **AC2.4** `wrapping`: a visible container with at least 3 visible in-flow children that aren't `display: inline` (ADR 0004), all on one row at the reference, that now form 2 or more rows where some row holds at least 2 children and the last row holds exactly 1. The last child is reported. A container with a `small-range` failure at that width doesn't also get a `wrapping` failure.
- **AC2.5** `small-range`: a container's arrangement of its in-flow children (§6.6) that holds for at most 4 px next to a breakpoint, with a different arrangement on both sides.
- **AC2.6** `clipped-content`: an element that hides overflow on an axis (`hidden` or `clip`), whose content reaches at least 1 px past its padding box on that axis, measured from its descendants' boxes and text ranges, and which isn't clipped on that axis at the reference. Excluded: horizontal clipping with `text-overflow: ellipsis`, vertical clipping with a `-webkit-line-clamp` other than `none`, and elements with a legacy `clip` other than `auto`.
- **AC2.7** Invisible elements never take part: `display: none`, `visibility` other than `visible`, `opacity: 0`, or a box of 1 px or less on either axis.
- **AC2.8** The detectors are pure functions of a snapshot and the reference, and they're tested on recorded snapshots without a browser.

**F3. Exact ranges and confirmation** (§6.6, §6.7)
- **AC3.1** Each failure's range boundaries are found by bisection between neighbouring sampled widths where its presence changes, to the exact pixel. A failure present at `--max` extends to `--max`.
- **AC3.2** For the demo fixture in Chromium, the failures and ranges are exactly those of §12.2, and the four decoys of §12.1 aren't reported.
- **AC3.3** Each failure is checked on a fresh page load at the middle width of each of its ranges. A failure that reproduces in at least one is `confirmed`; the others are reported separately as `resize-only`.
- **AC3.4** Two runs on the same page give the same JSON report, apart from timings.
- **AC3.5** Pages are swept with `--concurrency` pages at once (default 2), each in its own context, and the report keeps the command-line order.

**F4. Culprits** (§6.8, Chromium only)
- **AC4.1** For each confirmed `viewport-protrusion`, `element-protrusion`, `collision` and `clipped-content` failure, layoutsweep reads the matched CSS rules of the failing elements through CDP, and lists the candidate declarations of §6.8, at most 8 per failure.
- **AC4.2** A candidate is `confirmed` only when switching it off at the failure's middle width makes the failure disappear while its elements stay visible (ADR 0005). layoutsweep then restores the original rule text and checks that the failure is back; if it isn't, the result is `inconclusive` and a warning says so.
- **AC4.3** For the demo fixture, `.promo { min-width: 400px }` at `demo.html:13` is a confirmed culprit and `.promo { width: 100% }` isn't; `.badge-table { width: 240px }` at `demo.html:18` is a confirmed culprit.
- **AC4.4** A `small-range` failure's culprit is the pair of media queries around the gap. For the demo fixture: "no rule applies at 768: `(max-width: 767px)` ends at 767 and `(min-width: 769px)` starts at 769".
- **AC4.5** In Firefox and WebKit, or with `--no-culprits`, culprits are skipped, and the report says why.

**F5. Screenshots** (§6.9)
- **AC5.1** Each confirmed failure gets one PNG at its middle width: the failing elements outlined in red (and the parent in blue, for `element-protrusion`), cropped to the union of their boxes plus 40 px on each side, clamped to the page.
- **AC5.2** The outlines are removed right after each screenshot, and they're never present while collecting.

**F6. Reports, exit codes and the library** (§4)
- **AC6.1** The text report lists each page, then its failures sorted by first width. Each line shows the type, the element selectors, the ranges, the detail, and any confirmed culprit as `file:line`. A page without failures says "no layout failure found at N widths".
- **AC6.2** `--write json=PATH` writes the schema of §4.4, and `--json` prints it to stdout instead of the text report.
- **AC6.3** `--write html=DIR` writes `DIR/index.html` and `DIR/shots/*.png`. The HTML makes no external request, and each failure shows a bar from `--min` to `--max` with its ranges marked, its screenshot and its culprits.
- **AC6.4** `--write markdown=PATH` writes the PR comment of §4.5, whose first line is `<!-- layoutsweep-report -->`.
- **AC6.5** Exit codes follow §4.9. `--fail-on failure` (the default for `check`) exits 1 when any page has a confirmed failure; `--fail-on never` exits 0 after any completed run.
- **AC6.6** No report, in any format, contains "pixel-perfect", "fully responsive", "no layout bugs", "verified" or "guaranteed". A test checks every format's output for the demo fixture.
- **AC6.7** The library exports `sweepUrl(url, options)` and `sweepPage(page, options)`. `sweepPage` never navigates: it sweeps the page as the caller left it, and confirms by resizing to `--max` and back instead of reloading.

**F7. Regression mode** (§4.1, §6.10)
- **AC7.1** `layoutsweep diff --base URL --head URL [--path PATH ...]` sweeps each path (default `/`) on both sites with the same options. Each head failure is `new` unless a base failure on the same path, with the same type and selectors, has an overlapping range, in which case it's `existing`. Each base failure without such a match is `fixed`.
- **AC7.2** `diff` defaults to `--fail-on new`, which exits 1 only when there's at least one new confirmed failure.

**F8. Browsers** (§6.2)
- **AC8.1** `--browser chromium|firefox|webkit` (default `chromium`) and `--channel` (for example `chrome`) select the browser. A browser that isn't installed exits 3 with the exact `npx playwright install` command.
- **AC8.2** In Firefox and WebKit, the demo fixture gives the same failures and ranges as in Chromium. If an engine differs, record the difference in §12.3 with evidence in a `docs:` commit, and make the test assert the recorded values.

**F9. Demo** (§4.8)
- **AC9.1** `layoutsweep demo` sweeps the bundled fixture in Chromium, prints the text report, writes the HTML report to a temp directory and prints its path. It exits 0 when the results match §12.2 and AC4.3, and otherwise exits 4 with "the demo didn't reproduce; please open an issue".
- **AC9.2** It finishes in under 20 seconds on a laptop. A test fails if it takes more than 60.

**F10. GitHub Action** (§4.7)
- **AC10.1** `action.yml` builds layoutsweep from the action's own checkout, installs Chromium with its system dependencies, runs `check` on the given URLs (or `diff` when `base-url` is set), appends the Markdown report to the job summary, uploads the HTML report as an artifact, sets the `verdict` output, and exits with layoutsweep's exit code.
- **AC10.2** With `comment: true`, it updates its earlier comment, found by the `<!-- layoutsweep-report -->` marker, or creates one. On a read-only token (pull requests from forks) it prints a warning and continues.
- **AC10.3** It refuses `pull_request_target` with an error and exit code 2.
- **AC10.4** On the playground repo, a PR that adds `min-width: 400px` to a full-width element gets a comment with one new `viewport-protrusion` from 320 to 399, and the job fails. This one is checked by hand (§12.5) and recorded in PROGRESS; it has no automated test.

### 3.3 Non-goals
- Judging visual design: spacing, alignment, colours, typography.
- Clicking, logging in or filling forms. The library covers flows inside the user's own tests.
- Crawling a site. URLs come from the command line or `--urls-file`.
- Right-to-left layouts and content cut off at the left edge. They're v0.2 candidates.
- Heights: the viewport height is fixed. Sweeping heights is a v0.2 candidate.
- Iframe contents and shadow DOM internals. The `iframe` element and the shadow host themselves are checked.
- Automatic fixes. layoutsweep names and proves a culprit; changing the CSS is the user's job.

### 3.4 Cut line (if behind schedule)
Cut in this order: the Action's sticky comment (keep the job summary and the artifact); the HTML report (keep JSON, Markdown and the PNGs); Firefox and WebKit (AC8.1 keeps Chromium and `--channel`, AC8.2 moves to v0.2); `diff` (F7); culprits for collisions (keep them for protrusion and clipping). Never cut exact ranges (AC3.1), fresh-load confirmation (AC3.3), the reference rule, the 1 px thresholds, proving culprits by switching them off (AC4.2), the demo, or the wording rule (AC6.6).

## 4. Interfaces

### 4.1 CLI
```text
layoutsweep check URL... [--urls-file FILE] [--min 320] [--max 1440] [--step 16] [--height 900]
                  [--browser chromium|firefox|webkit] [--channel NAME]
                  [--wait load|networkidle|SELECTOR] [--settle MS] [--timeout SECONDS]
                  [--cookie NAME=VALUE ...] [--header "NAME: VALUE" ...] [--ignore SELECTOR ...]
                  [--no-culprits] [--concurrency N] [--fail-on failure|never]
                  [--json] [--write json=PATH] [--write html=DIR] [--write markdown=PATH]
                  [--no-color] [-v]
layoutsweep diff  --base URL --head URL [--path PATH ...] [the options of check]
                  [--fail-on new|failure|never]
layoutsweep demo  [--json]
layoutsweep version
```
- `URL` is an http(s) URL or a local file path. `--urls-file` reads one URL per line; blank lines and lines starting with `#` are skipped.
- `--wait` (default `load`) is followed by `--settle` milliseconds of waiting (default 500), once per page load, not per resize.
- `--cookie` sets a cookie for each target's host. `--header` adds an HTTP header to every request from the context. Their values never appear in reports.
- `--ignore` skips matching elements and everything inside them (cookie banners, chat widgets). It can repeat.
- `--write` can repeat. `--json` and the text report are mutually exclusive on stdout.
- `-v` prints progress to stderr: widths, renders, bisection steps and culprit checks.
- Colour is on when stdout is a terminal, and off with `--no-color` or when `NO_COLOR` is set.
- `version` prints `layoutsweep <version> (playwright <version>)`.

### 4.2 Library API (`src/index.ts`)
```ts
import { sweepPage, sweepUrl } from 'layoutsweep';

// On its own: launches a browser, loads the page, sweeps it, closes the browser.
const result = await sweepUrl('https://example.com', { min: 320, max: 1440, browser: 'chromium' });

// Inside a Playwright test, on a page the test already set up:
const fromTest = await sweepPage(page, { ignore: ['#cookie-banner'] });
expect(fromTest.failures.filter((f) => f.confirmed)).toEqual([]);
```
- Options: `min`, `max`, `step`, `height`, `ignore`, `culprits` (default `true`, Chromium only), `screenshotsDir` (default: no screenshots), plus `browser`, `channel`, `wait`, `settle`, `timeout`, `cookies` and `headers` for `sweepUrl`.
- Both return the page object of §4.4. `sweepPage` never navigates. It confirms by resizing to `max` and back (AC6.7), and leaves the viewport at its original size.
- `sweepUrl` throws `EnvironmentError` when the browser isn't installed or the page doesn't load, so a test can't pass on a page that never loaded. Both throw `UsageError` for invalid options. With `screenshotsDir`, each failure's `screenshot` is its PNG's path in that directory.

### 4.3 Failure types and their names in reports
| Type | Text and Markdown label | Elements reported |
|---|---|---|
| `viewport-protrusion` | Sideways scroll | each outermost element past the viewport (one failure per element) |
| `element-protrusion` | Sticks out of its parent | the element (the parent is in `detail`) |
| `collision` | Overlap | both siblings |
| `wrapping` | Wraps alone | the last child |
| `small-range` | Layout for N px | the container |
| `clipped-content` | Clipped (right) or Clipped (bottom) | the clipping element |

A failure's ID is `<type>@<selectors joined by " | ">`. A `clipped-content` ID always ends in `#x` (right) or `#y` (bottom), so clipped content on both axes gives two failures.

### 4.4 JSON report (`"schema": 1`)
```json
{
  "schema": 1,
  "tool": {"name": "layoutsweep", "version": "1.0.0"},
  "browser": {"name": "chromium", "version": "160.0.8195.19"},
  "options": {"min": 320, "max": 1440, "step": 16, "height": 900},
  "seconds": 4.2,
  "verdict": "failures",
  "counts": {"pages": 1, "failures": 7, "resize_only": 0},
  "pages": [
    {
      "url": "file:///home/me/demo.html",
      "path": null,
      "breakpoints": [768, 769],
      "widths_checked": 110,
      "warnings": [],
      "error": null,
      "failures": [
        {
          "id": "viewport-protrusion@section:nth-of-type(1) > div.promo",
          "type": "viewport-protrusion",
          "elements": ["section:nth-of-type(1) > div.promo"],
          "ranges": [[320, 399]],
          "detail": "right edge at 400 px in a 359 px viewport",
          "confirmed": true,
          "status": null,
          "culprits": [
            {"selector": ".promo", "property": "min-width", "value": "400px", "source": "demo.html", "line": 13, "result": "confirmed"},
            {"selector": ".promo", "property": "width", "value": "100%", "source": "demo.html", "line": 13, "result": "not-the-cause"}
          ],
          "note": null,
          "screenshot": "shots/04-viewport-protrusion.png"
        }
      ],
      "resize_only": []
    }
  ]
}
```
- `verdict` is `failures` or `no-failures` for `check`, and `new-failures` or `no-new-failures` for `diff`. In `diff`, `status` is `new`, `existing` or `fixed`; in `check` it's `null`. `path` is set in `diff`.
- `detail` is measured at the failure's middle width (the first range's), the same width as the screenshot and the culprit checks.
- `culprits[].result` is `confirmed`, `not-the-cause` or `inconclusive` (AC4.2). `source` is the stylesheet's file name for files, or its URL. `line` is 1-based.
- `note` explains a failure that no declaration can be blamed for: for `small-range`, the media queries around the gap (AC4.4). Otherwise it's `null`.
- `screenshot` is the PNG's path inside the HTML report's directory, numbered in report order across all pages, or `null` when no HTML report was requested.
- `error` is the reason a page couldn't be swept (it failed to load), or `null`. A page with an error has no failures, and the run exits 3.
- Lists are sorted: pages in command-line order, failures by first width and then ID, culprits by source line. Two runs compare equal apart from `seconds` (AC3.4).

### 4.5 Markdown report (the PR comment)
````markdown
<!-- layoutsweep-report -->
## layoutsweep: 7 layout failures on 1 page

**`demo.html`** (110 widths checked, 320–1440 px)

| Failure | Element | Widths | Culprit |
|---|---|---|---|
| Sideways scroll | `section:nth-of-type(1) > div.promo` | 320–399 | `.promo { min-width: 400px }` (demo.html:13) |
| Sticks out of its parent | `… > div.sidebar:nth-of-type(1) > div.badge-table` | 768–956 | `.badge-table { width: 240px }` (demo.html:18) |
| Layout for 1 px | `section.grid:nth-of-type(5)` | 768 | no rule applies at 768: `(max-width: 767px)` ends at 767 and `(min-width: 769px)` starts at 769 |

Screenshots are in this run's `layoutsweep-report` artifact.

<sub>layoutsweep 1.0.0 · Chromium 160 · "No layout failure found" covers the widths checked, not every state of the page.</sub>
````
The example shows three of the demo's seven rows. The line about screenshots appears only when an HTML report is written: it names the artifact when the `LAYOUTSWEEP_ARTIFACT` environment variable is set, as the Action sets it (§4.7), and otherwise says "Screenshots are in the HTML report." The table lists at most 20 failures per page, in the order of §4.4; past that, a line says "…and N more in the full report." A selector longer than 60 characters keeps as many of its last parts as fit in 60 characters after a leading `… > `. In `diff` mode it lists new failures only, and when there are existing or fixed ones, adds a line with their counts.

### 4.6 HTML report
`DIR/index.html` and `DIR/shots/`. One page, with inline CSS and no scripts, fonts, or external images. For each swept page: the URL, the widths checked, and its failures. For each failure: the label, the selectors, a bar from `min` to `max` with its ranges shaded and labelled, the detail, the culprits with their results, and the screenshot. It works when opened from disk.

### 4.7 GitHub Action (`action.yml`, composite)
Inputs: `url` (required: the site to sweep, usually a preview deployment), `paths` (newline-separated, default `/`), `base-url` (optional: switches to `diff` against this site), `fail-on` (default `failure`, or `new` with `base-url`), `args` (extra arguments), `comment` (default `false`), `github-token` (default `${{ github.token }}`). Output: `verdict`.

Steps:
1. If `github.event_name` is `pull_request_target`, print an error explaining why (the job would run the PR's code with write access) and exit 2.
2. Set up Node 26, install and build layoutsweep from the action's own checkout (`${{ github.action_path }}`), and run `pnpm exec playwright install --with-deps chromium` there. pnpm runs through `npx`, at the version in the action's `packageManager` field: `pnpm/action-setup` reads `packageManager` from the calling repository's `package.json` and fails when that names another version or none.
3. Run `check` on `url` joined with each path, or `diff --base <base-url> --head <url> --path …`, with `--write json=…`, `--write markdown=…`, `--write html=$RUNNER_TEMP/layoutsweep-report` and `LAYOUTSWEEP_ARTIFACT=layoutsweep-report` in the environment, and keep the exit code.
4. Append the Markdown report to `$GITHUB_STEP_SUMMARY`, and set `verdict` from the JSON (`error` when no JSON was written).
5. Upload `$RUNNER_TEMP/layoutsweep-report` with `actions/upload-artifact` as `layoutsweep-report`.
6. With `comment: true` on a `pull_request` event: find the bot comment that starts with `<!-- layoutsweep-report -->` and update it, or create one, through `gh api`. A 403 (read-only token on a fork) prints a warning and continues; so does any other failure to comment, so the job's result stays layoutsweep's.
7. Exit with layoutsweep's exit code.

Usage, shown in the README:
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

### 4.8 Demo (`layoutsweep demo`)
`layoutsweep demo [--json]` sweeps `fixtures/demo.html` from the installed package in Chromium with the default options, prints the text report (or JSON), writes the HTML report to a new temp directory, and prints the path of its `index.html` (on stderr with `--json`). It compares the results with §12.2 and AC4.3 (AC9.1). When Chromium isn't installed, it exits 3 with `npx playwright install chromium`.

### 4.9 Exit codes
| Code | Meaning |
|---|---|
| 0 | The run completed, and no page failed the `--fail-on` policy. |
| 1 | The run completed, and at least one page failed it: by default, a confirmed failure (`check`) or a new confirmed failure (`diff`). |
| 2 | Usage error. |
| 3 | Environment error: a browser isn't installed, a page failed to load (network error, HTTP 400 or more, timeout), or a `--write` output couldn't be written. |
| 4 | Internal error, or the demo didn't reproduce. |

## 5. Architecture

```text
src/cli.ts           argument parsing (node:util parseArgs), commands, output, exit codes
src/index.ts         the library API: sweepUrl, sweepPage, types
src/types.ts         Snapshot, ElementRecord, Failure, Culprit, PageResult, options
src/browser.ts       launch, contexts, page setup (§6.1), loading and waiting
src/collect.ts       the in-page collector (one self-contained function, §6.4)
src/breakpoints.ts   media rules from the CSSOM and CDP, parsing, sampled widths (§6.3)
src/detect.ts        the six detectors (pure, §6.5)
src/ranges.ts        bisection and the small-range scan (pure over a presence callback, §6.6)
src/sweep.ts         one page: sampling, detection, ranges, confirmation, culprits, screenshots
src/culprit.ts       CDP: matched styles, candidates, switch off, measure, restore (§6.8)
src/shots.ts         outlines and cropped screenshots (§6.9)
src/diff.ts          matching base and head failures (§6.10)
src/report/          text.ts, json.ts, markdown.ts, html.ts
src/demo.ts          the demo and its comparison with §12.2
fixtures/demo.html   the demo fixture (§12.1), shipped in the package
```

**One `check` run:**
1. `cli` parses the arguments and builds the options. `browser` launches the browser once.
2. For each URL, at most `--concurrency` at a time, `sweep` gets a fresh context and page from `browser`, which sets the page up and loads it (§6.1).
3. `sweep` reads the breakpoints and builds the sampled widths (§6.3), collects the reference at `max`, then every sampled width, and runs `detect` on each.
4. `ranges` finds the exact boundaries and runs the small-range scan (§6.6). `sweep` confirms each failure on a fresh load (§6.7), then, at each confirmed failure's middle width, runs `culprit` (§6.8) and `shots` (§6.9).
5. `report` renders, and `cli` writes the outputs and sets the exit code.

**Concurrency.** Pages run in parallel, each in its own context. Within a page everything is sequential, because resizing is page-wide.

## 6. Algorithms

### 6.1 Loading and page setup
1. **Context:** viewport `{width: max, height}`, `reducedMotion: 'reduce'`, `extraHTTPHeaders` from `--header`, and a cookie for each target's host from `--cookie`, added with `context.addCookies` before navigating.
2. **No animations:** an init script (`context.addInitScript`) adopts a constructed stylesheet into the document before any page script runs: `const s = new CSSStyleSheet(); s.replaceSync(CSS); document.adoptedStyleSheets = [...document.adoptedStyleSheets, s];` where `CSS` is `*, *::before, *::after { animation-delay: 0s !important; animation-duration: 0s !important; animation-iteration-count: 1 !important; transition-delay: 0s !important; transition-duration: 0s !important; caret-color: transparent !important; scroll-behavior: auto !important; }`.
3. **Load:** `page.goto(url, { waitUntil, timeout })`, where `waitUntil` is `networkidle` for `--wait networkidle` and `load` otherwise. A main-document response with status 400 or more is an environment error (file URLs have no response). For a selector `--wait`, wait after the load until it's visible.
4. **Settle:** `await document.fonts.ready`, then wait `--settle` milliseconds.
5. **Resize:** `page.setViewportSize({ width, height })`, then two `requestAnimationFrame` callbacks in the page, then collect. The viewport width used everywhere is the snapshot's `documentElement.clientWidth`.

### 6.2 Browsers
`--browser` picks Chromium (the default), Firefox or WebKit; `--channel` picks an installed branded Chromium (`chrome`, `msedge`). The browser is launched once per run. A launch error saying the executable doesn't exist becomes exit 3 with `npx playwright install <browser>`. CDP features (§6.3 in Chromium, §6.8) exist only in Chromium; the other engines skip them with a note in the page's `warnings`.

### 6.3 Breakpoints and sampled widths
- **Media texts.** In Chromium: `CSS.enable` before navigating, then `CSS.getMediaQueries`, and each `CSSMedia.text`. In Firefox and WebKit: a walk of `document.styleSheets` in the page, recursing into `CSSImportRule.styleSheet`, `CSSMediaRule`, `CSSSupportsRule`, `CSSLayerBlockRule`, `CSSContainerRule` and nested style rules, and reading `media.mediaText` from media rules. A sheet whose `cssRules` throws (cross-origin) is skipped and its URL goes into `warnings`.
- **Parsing** (pure). Each media text is split into queries, and each width feature gives the first integer width where the query's value changes. `em` and `rem` count as 16 px; other units are ignored.

| Feature | Breakpoint |
|---|---|
| `min-width: X` | ⌈X⌉ |
| `max-width: X` | ⌊X⌋ + 1 |
| `width >= X`, `X <= width` | ⌈X⌉ |
| `width > X`, `X < width` | ⌊X⌋ + 1 |
| `width <= X`, `X >= width` | ⌊X⌋ + 1 |
| `width < X`, `X > width` | ⌈X⌉ |
| `A <= width <= B` (and the other mixes) | both ends, by the rules above |

- **Sampled widths** (AC1.3): every `step` from `min` to `max`, plus `max`, plus b−1 and b for every breakpoint b, all kept inside `[min, max]`, deduplicated and sorted.

### 6.4 The collector and selectors
`collect({ ignore, limit })` runs in the page and returns `{ vw, sw, els, truncated }`: `document.documentElement.clientWidth` and `scrollWidth`, the element records, and whether `limit` (20,000) cut the walk short.
- **Walk:** the elements under `document.body`, in document order. It skips `head`, `script`, `style`, `template` and `noscript` elements, elements matching an `ignore` selector, and the children of any `svg`.
- **Record:** `sel`; `parent` (the index of the nearest collected ancestor, or −1); the box from `getBoundingClientRect()` plus `scrollX` and `scrollY` as `x`, `y`, `w`, `h`; the computed `display`, `visibility`, `position`, `opacity` (a number: the element's computed opacity times its collected ancestors', so content inside a transparent container counts as invisible), `overflowX`, `overflowY`, `textOverflow`, `-webkit-line-clamp` and `clip`; and `clipOverX` and `clipOverY`.
- **Clip overflow:** for an axis whose overflow is `hidden` or `clip`, the farthest right (or bottom) edge among the element's visible descendant elements' boxes (AC2.7) and its non-blank text nodes' range rectangles, minus the padding box's edge: `rect.right − borderRightWidth` (or `rect.bottom − borderBottomWidth`). A descendant that doesn't show overflow on that axis (any `overflow` but `visible`) contributes its own box, not its content, which it clips itself. 0 when the axis doesn't hide overflow or nothing reaches past the edge.
- **Selector:** from the element up to, but not including, `body`, build one part per element: the lower-case tag; if the element has an `id` that's unique in the document, `tag#id` (escaped with `CSS.escape`), and stop climbing; otherwise each class in DOM order as `.class` (escaped), then `:nth-of-type(n)` when the parent has more than one child element with the same tag (n counts from 1 among those). Join the parts with ` > `.

### 6.5 The detectors
Helpers: `right(e) = x + w`; `bottom(e) = y + h`; `visible(e)` per AC2.7; `clips(v)` is true for `hidden`, `clip`, `auto` and `scroll`; `inFlow(e)` is true for `static`, `relative` and `sticky` positions; `boxed(e)` is true when `display` isn't `inline` (ADR 0004). `ref(…)` returns the records of the given selectors in the reference snapshot for those selectors (§3.1). Every threshold is 1 CSS pixel, compared with `≥ 1`.
1. **viewport-protrusion** (AC2.1). If `sw − vw ≥ 1`, then for each visible e with `right(e) − vw ≥ 1` that has no ancestor a with `clips(a.overflowX)` and `right(a) − vw < 1`, and whose parent is missing or has `right(parent) − vw < 1`: one failure for e. Detail: "right edge at R px in a V px viewport".
2. **element-protrusion** (AC2.2). For each visible e, not `fixed`, with a visible parent p whose `display` isn't `inline` or `contents`, where `right(e) − vw < 1`: e is outside p when `!clips(p.overflowX)` and (`right(e) − right(p) ≥ 1` or `p.x − e.x ≥ 1`), or when `!clips(p.overflowY)` and (`bottom(e) − bottom(p) ≥ 1` or `p.y − e.y ≥ 1`). It's a failure when e is outside p and the reference pair `ref(e, p)` isn't outside on any side. Detail: "out of <p's selector> by N px".
3. **collision** (AC2.3). For each pair of visible, boxed, non-`fixed` siblings a and b whose overlap is at least 1 px on both axes, and whose reference pair doesn't overlap that way: one failure for the pair, in document order. Detail: "overlap of W × H px".
4. **wrapping** (AC2.4). For each visible container whose visible, in-flow, boxed children number at least 3, and which all share one row (tops within 1 px) in their reference: group the current children into rows by `Math.round(y)`. If there are 2 or more rows, some row has at least 2 children and the last row has exactly 1, that last child is a failure. Detail: "rows 3+1".
5. **small-range** (AC2.5): §6.6.
6. **clipped-content** (AC2.6). For each visible e with `clip` equal to `auto`: if `clipOverX ≥ 1`, `textOverflow` isn't `ellipsis`, and the reference e has `clipOverX < 1`, a failure with ID suffix `#x`; if `clipOverY ≥ 1`, `-webkit-line-clamp` is `none`, and the reference e has `clipOverY < 1`, a failure with ID suffix `#y`. Detail: "N px of content hidden at the right" (or "at the bottom").

### 6.6 Exact ranges and the small-range scan
- **Presence:** `present(id, w)` collects width w (cached) and runs the detectors.
- **Bisection:** for each failure ID seen at any sampled width, walk the sorted samples. Between neighbours a < b where it's absent at a and present at b, bisect the integers in (a, b] for the first width where it's present. Where it's present at a and absent at b, bisect [a, b) for the last. The ranges are the maximal runs. Bisection assumes one change between neighbours; a failure that flickers inside one gap gets the boundary that bisection lands on.
- **Small-range scan:** for each breakpoint b, collect every width from b−5 to b+5 inside `[min, max]`. For each visible container with at least 2 visible, in-flow, boxed children, its arrangement is its row sizes from top to bottom, with rows grouped by `Math.round(y)`, joined by `+`. A maximal run of one arrangement at most 4 px long, with a different arrangement on both sides inside the window, is a `small-range` failure on the container, with the run as its range. Detail: "rows 2+1, between 1+1+1 and 3".
- `wrapping` failures of a container are removed at widths inside that container's `small-range` ranges (AC2.4).

### 6.7 Confirmation
For each failure, take each range's middle width ⌊(first + last) / 2⌋ in order. Open a new page in the same context at that viewport width, set it up and load it (§6.1), collect once without resizing, and run the detectors with the references from the sweep. The failure is `confirmed` at the first range where it's present; if it's present at none, it's `resize-only`. `sweepPage` resizes to `max` and back instead of loading a new page (AC6.7).

### 6.8 Culprits (Chromium)
- **Setup:** a CDP session per page, with `DOM.enable` and `CSS.enable` sent before navigating. Every `CSS.styleSheetAdded` event's header is kept: `styleSheetId`, `sourceURL`, `startLine`.
- **Candidates:** at the failure's middle width, on the swept page, find each failing element's node (`DOM.getDocument` with `depth: 0`, then `DOM.querySelector` with its selector) and its `CSS.getMatchedStylesForNode`. For `clipped-content`, also use the descendants whose boxes reach past the edge. Keep the declarations in rules with origin `regular` and a source range, whose property is one of `width`, `min-width`, `max-width`, `height`, `min-height`, `flex`, `flex-basis`, `flex-shrink`, `grid-template-columns`, `white-space`, `left`, `right`, `top`, `margin-left`, `margin-right`, `padding-left` or `padding-right`, and whose value contains a length with a unit (`px`, `rem`, `em`, `ch`, `vw`, `%`) or `nowrap`. Take them from the last matched rule's last declaration backwards, at most 8.
- **Proof:** for each candidate, check that the failure is present. Replace the rule's style text with one in which the declaration's text is commented out (`/* … */`), through `CSS.setStyleTexts`. Wait two animation frames, collect and detect; if any of the failure's elements, or the element the declaration was found on, is no longer visible (AC2.7), the failure counts as present, because hiding an element doesn't fix it (ADR 0005). Then take the rule's new range from the style that `CSS.setStyleTexts` returns, restore the original text in a `finally` block, wait two animation frames, and collect and detect again. The result is `confirmed` when the failure was gone with the declaration off and back after the restore; `not-the-cause` when it stayed; and `inconclusive`, with a warning, when it didn't come back.
- **Source and line:** the header's `sourceURL` (the file name for `file://` URLs), and the line `header.startLine + range.startLine + 1`.
- **Small-range:** from the parsed breakpoints, name the query that stops applying just before the range and the one that starts applying just after it (AC4.4).

### 6.9 Screenshots
At the failure's middle width on the swept page: scroll the first element into view (`block: 'center'`), and add one absolutely positioned `div` per element at its document box, with a 2 px outline (red for failing elements, blue for an `element-protrusion` parent), `pointer-events: none`, the maximum `z-index`, and a `data-layoutsweep` attribute. Take `page.screenshot({ clip, fullPage: true })`, where `clip` is the union of the boxes plus 40 px on each side, clamped to the page's scroll size. Then remove every `[data-layoutsweep]` element. Files are named `NN-<type>.png`, numbered in report order.

### 6.10 Regression mode
`diff` sweeps each path on the base and the head sites with the same options. A head failure is `existing` when a base failure on the same path has the same type and selectors and an overlapping range; otherwise it's `new`. A base failure without such a match is `fixed`. Only confirmed failures take part; resize-only ones are listed but never counted.

## 7. Security and trust rules
1. **It only looks.** layoutsweep loads the URLs it's given and changes nothing on them except the three temporary edits in CLAUDE.md's rules. It never clicks, types or submits.
2. **Secrets stay out of reports.** Cookie and header values never appear in any report or log; they show as `[redacted]`. That includes page text that echoes them, such as an ID or a stylesheet URL, for values of at least 4 characters (ADR 0006).
3. **Screenshots can show private content** when cookies are used. Reports stay on disk; the Action uploads them only as a workflow artifact. The README says so.
4. **It runs on a PR's code in CI.** The Action refuses `pull_request_target` (AC10.3), which would run a PR's code with write access.
5. **Campaign etiquette** (§9.3): one page at a time per host, and one sweep per page per day.

## 8. Stack and repository layout

### 8.1 Stack (versions checked Dec 14, 2026)
- Node 26 (Active LTS since Oct 28, 2026). Node 22 and 24 are supported and tested.
- TypeScript 7.0, the native compiler (stable since Jul 8, 2026). Only the `tsc` command is used; its programmatic API isn't stable until 7.1.
- Playwright 1.66, the latest on Dec 14, 2026 (Chromium 160, Firefox 162, WebKit 27.2).
- Vitest 5, Biome 2.5 (pinned at 2.5.15; 2.6 was already out on Dec 14, 2026) and pnpm 11 (11.29.1; pnpm 12 was already out), which needs Node 22 or later.
- GitHub Actions are pinned to full commit SHAs, with the version in a comment. Phase 0 looks each one up with `gh api repos/<action>/releases/latest --jq .tag_name`, then `gh api repos/<action>/commits/<tag> --jq .sha`.

### 8.2 Layout
```text
.
├── action.yml                    # Phase 7
├── action/                       # run.sh, comment.sh (Phase 7)
├── fixtures/demo.html            # §12.1, shipped in the package
├── src/                          # §5
├── scripts/record-snapshots.mjs  # writes test/snapshots/ from the demo fixture
├── test/                         # *.test.ts, snapshots/
├── campaign/                     # Phase 8: pages.txt; out/ is ignored
├── docs/                         # SPEC, PLAN, PROGRESS, RESEARCH, CAMPAIGN, adr/
├── .github/workflows/ci.yml      # Phase 0
├── .github/workflows/release.yml # Phase 7
├── biome.json  package.json  pnpm-lock.yaml  tsconfig.json  tsconfig.build.json  vitest.config.ts
└── README.md  LICENSE  CHANGELOG.md  CONTRIBUTING.md
```

### 8.3 `package.json`
```json
{
  "name": "layoutsweep",
  "version": "0.1.0",
  "description": "Find the exact viewport widths where a responsive layout breaks, and the CSS behind each failure.",
  "type": "module",
  "license": "MIT",
  "author": "nahoomg",
  "repository": {"type": "git", "url": "git+https://github.com/nahoomg/layoutsweep.git"},
  "homepage": "https://github.com/nahoomg/layoutsweep#readme",
  "bugs": "https://github.com/nahoomg/layoutsweep/issues",
  "keywords": ["responsive", "layout", "css", "overflow", "playwright", "testing", "reflow", "accessibility"],
  "bin": {"layoutsweep": "dist/cli.js"},
  "exports": {".": {"types": "./dist/index.d.ts", "default": "./dist/index.js"}},
  "files": ["dist", "fixtures/demo.html"],
  "engines": {"node": ">=22"},
  "packageManager": "pnpm@11.29.1",
  "scripts": {
    "build": "tsc -p tsconfig.build.json",
    "typecheck": "tsc --noEmit",
    "lint": "biome check .",
    "fmt": "biome check --write .",
    "test": "vitest run",
    "check": "pnpm lint && pnpm typecheck && pnpm build && pnpm test",
    "record-snapshots": "pnpm build && node scripts/record-snapshots.mjs"
  },
  "dependencies": {"playwright": "^1.66.0"},
  "devDependencies": {
    "@biomejs/biome": "2.5.15",
    "@types/node": "^22.0.0",
    "typescript": "^7.0.2",
    "vitest": "^5.0.0"
  }
}
```
`src/cli.ts` starts with `#!/usr/bin/env node`, which tsc keeps in `dist/cli.js`.

### 8.4 `tsconfig.json` and `tsconfig.build.json`
```json
{
  "compilerOptions": {
    "target": "es2024",
    "module": "nodenext",
    "lib": ["es2024", "dom", "dom.iterable"],
    "types": ["node"],
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "verbatimModuleSyntax": true,
    "isolatedModules": true,
    "skipLibCheck": true,
    "noEmit": true
  },
  "include": ["src", "test", "vitest.config.ts"]
}
```
`tsconfig.build.json` extends it with `"noEmit": false`, `"rootDir": "src"`, `"outDir": "dist"`, `"declaration": true` and `"sourceMap": true`, and includes only `src`. The `dom` libraries are there for the collector, which runs in the page but is type-checked in Node.

### 8.5 `biome.json`
```json
{
  "$schema": "./node_modules/@biomejs/biome/configuration_schema.json",
  "files": {"includes": ["**", "!**/dist", "!**/fixtures", "!**/test/snapshots", "!**/campaign/out"]},
  "formatter": {"indentStyle": "space", "indentWidth": 2, "lineWidth": 100},
  "linter": {"enabled": true, "rules": {"recommended": true}},
  "javascript": {"formatter": {"quoteStyle": "single"}}
}
```

### 8.6 `vitest.config.ts`
```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    pool: 'forks',
  },
});
```

### 8.7 `.github/workflows/ci.yml`
```yaml
name: ci
on:
  pull_request:
  push:
    branches: [main]
permissions:
  contents: read
jobs:
  test:
    runs-on: ubuntu-24.04
    strategy:
      fail-fast: false
      matrix:
        node: ["22", "24", "26"]
    steps:
      - uses: actions/checkout@<sha>  # <version>
      - uses: pnpm/action-setup@<sha>  # <version>; reads packageManager
      - uses: actions/setup-node@<sha>  # <version>
        with:
          node-version: ${{ matrix.node }}
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - run: pnpm exec playwright install --with-deps chromium firefox webkit
      - run: pnpm check
  ci:
    if: always()
    needs: [test]
    runs-on: ubuntu-24.04
    steps:
      - run: test "${{ needs.test.result }}" = success
```
The `ci` job is the one required check, so the matrix can change without touching branch protection.

### 8.8 Release (Phase 7 writes it, Phase 8 uses it)
`.github/workflows/release.yml` runs on tags `v*` with `permissions: contents: write, id-token: write`. It checks out the tag, sets up pnpm and Node 26, updates npm with `npm install -g npm@11` (staged publishing needs a recent npm 11), runs `pnpm install --frozen-lockfile`, installs Chromium, Firefox and WebKit (`pnpm check` runs the cross-browser tests), and runs `pnpm check`. It fails unless `package.json`'s version equals the tag without its `v`. Then it runs `npm stage publish` with no token: trusted publishing authenticates through OIDC and adds provenance. Last, it writes the tag's CHANGELOG section with `awk -v v="${GITHUB_REF_NAME#v}" '$0 ~ "^## \\[" v "\\]" {f=1; next} /^## \[/ {f=0} f' CHANGELOG.md > "$RUNNER_TEMP/notes.md"` and runs `gh release create "$GITHUB_REF_NAME" --draft --notes-file "$RUNNER_TEMP/notes.md"`. The human approves the staged version on npmjs.com with 2FA, then publishes the draft release.

## 9. Quality system

### 9.1 Tests
- Pure tests (detectors, breakpoint parsing, ranges with a fake presence function, diff matching, report rendering) run without a browser, on recorded snapshots and synthetic data.
- Browser tests serve pages from `file://` paths or a `node:http` server on 127.0.0.1 started by the test. A second server on another port provides the cross-origin stylesheet for AC1.4.
- Cross-browser tests (`describe.each`) cover the collector, the detectors and the demo fixture's ranges (AC8.2).
- Report outputs are compared with golden files in `test/golden/`, updated with `UPDATE_GOLDEN=1 pnpm test`.
- The end-to-end test (§12.4) runs in CI on every Node version.

### 9.2 Recorded snapshots
`scripts/record-snapshots.mjs` loads the demo fixture in Chromium and writes `test/snapshots/demo-<width>.json` for widths 320, 359, 399, 400, 419, 420, 539, 540, 599, 600, 719, 720, 767, 768, 769, 796, 797, 956, 957 and 1440: the first and last width of every failure in §12.2, the widths just outside them, and the reference. The detector tests use them with no browser, and re-recording them is its own `test:` commit.

### 9.3 The campaign (the launch gate)
`campaign/pages.txt` lists 50 public pages: home pages and docs pages of open-source projects first, built with a mix of stacks (Tailwind, Bootstrap, plain CSS, Docusaurus, VitePress, Hugo, Astro, Next.js). None may need a login or sit behind a bot check. The human picks them in Phase 6.
1. Run `layoutsweep check --urls-file campaign/pages.txt --concurrency 1 --write json=campaign/out/run.json --write html=campaign/out/report`.
2. Draw 50 confirmed failures at random with a fixed seed (or take all of them if there are fewer), and label each one `real` (a visitor would see a problem at that width) or `artifact`, by opening the page at the middle width in a normal browser.
3. Pick 10 confirmed culprits at random and check each by hand: in DevTools, at the middle width, untick the declaration and see the failure disappear.
4. Write `docs/CAMPAIGN.md`: pages, failures by type, confirmed versus resize-only counts, the labels, the culprit checks, and the run time per page (median and maximum).
5. For real failures on open-source sites, file an issue or a PR with the screenshot and the culprit before posting about it.

**Gate:** at least 90% of the labelled failures are `real`; all 10 hand-checked culprits behave as reported; the median sweep takes under 60 seconds per page.

## 10. Distribution
- npm: `npx layoutsweep check <url>`, or `pnpm add -D layoutsweep` for the library. Browsers come from Playwright: the first run without one exits 3 with the install command.
- Releases: §8.8. The human approves each staged version on npmjs.com and publishes the draft GitHub release.
- Before Phase 0 ends, the human reserves the name with a placeholder. In the scaffold, run `npm login`, `npm version 0.0.0 --no-git-tag-version`, `pnpm build` and `npm stage publish`, approve the staged version on npmjs.com with 2FA, then `git checkout package.json`. npm's staged publishing can create new packages.
- Phase 8: on npmjs.com, add a trusted publisher to `layoutsweep` (GitHub Actions; owner `nahoomg`; repository `layoutsweep`; workflow `release.yml`; staged publishing only) no more than 48 hours before pushing the tag, because npm expires unvalidated trusted-publisher configurations after 48 hours.
- The Action: `uses: nahoomg/layoutsweep@v1`. At each release the human moves the `v1` tag.

## 11. Decisions (resolved Dec 14, 2026)
1. **Names.** Product, package, CLI and repo `layoutsweep`. The repo `nahoomg/layoutsweep` already existed (public, created Dec 14, 2026), so Phase 0 pushes `main` instead of running `gh repo create`. The human reserves the npm name (§10); fallbacks `everywidth` and `reflowcheck`.
2. **GitHub owner and visibility.** Owner `nahoomg`. The owner name is also `nahoomg`: the cloud session that resolved this couldn't read the profile's display name, and `.name // .login` falls back to the login. Change it in `package.json` and `LICENSE` if you want your full name there. The repo is public.
3. **Defaults.** Confirmed: `min = 320`, `max = 1440`, `step = 16`, `height = 900`, `settle = 500`, `concurrency = 2`, `timeout = 30`, the 1 px thresholds, the 4 px small-range limit and the 20,000-element limit.
4. **Browsers in CI:** Chromium, Firefox and WebKit.
5. **Playground repo** for Phase 7: `nahoomg/layoutsweep-playground`, public, archived after launch. The human creates it.
6. **Campaign pages** (§9.3): chosen by the human in Phase 6.
7. **Contradictions found in review, and their fixes:**
   - AC6.6 bans "verified", so the culprit result for a failure that doesn't come back is `inconclusive`, not `unverified` (AC4.2, §4.4, §6.8).
   - §4.4's example names its screenshot `04-…`: sorted by first width and then ID, the demo's sideways scroll is its fourth failure. §4.5's example is an excerpt; "…and N more" appears only past 20 rows.
   - AC1.5's "collected at most once" covers the sweep; culprit checks and `sweepPage`'s confirmation collect again.
   - Every `clipped-content` ID carries `#x` or `#y` (§4.3, §6.5, §12.2).
   - The collector multiplies opacity down the tree and ignores invisible content when measuring clipping, and content clipped by a nested container counts as that container's box (§6.4). Both follow AC2.7's intent.
   - JSON adds `note` (the small-range explanation), page `error`, and `screenshot: null` without an HTML report (§4.4).

## 12. End-to-end verification scenario

### 12.1 The demo fixture
`fixtures/demo.html`, exactly. Its line numbers matter (AC4.3), and so do its sections' order (the selectors of §12.2). F1–F7 are planted failures; N1–N4 are decoys that must not be reported.
```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>layoutsweep fixture</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font: 16px/1.25 sans-serif; }
  section { margin-bottom: 8px; }

  /* F1 viewport protrusion: 320-399 */
  .promo { width: 100%; min-width: 400px; height: 40px; background: #fde; }

  /* F2 element protrusion: 768-956 */
  .layout { display: block; }
  .sidebar, .main { height: 40px; background: #eef; }
  .badge-table { width: 240px; height: 30px; background: #ccf; }
  @media (min-width: 768px) {
    .layout { display: flex; }
    .sidebar { flex: 0 0 25%; min-width: 0; }
    .main { flex: 1; }
  }

  /* F3 collision between absolutely positioned siblings: 320-419 */
  .toolbar { position: relative; height: 40px; }
  .logo { position: absolute; left: 0; top: 0; width: 200px; height: 40px; background: #dfd; }
  .search { position: absolute; right: 0; top: 0; width: 220px; height: 40px; background: #ffd; }

  /* F4 wrapping, one item left alone on the last row: 540-719 */
  .nav { display: flex; flex-wrap: wrap; }
  .nav > a { display: block; flex: 0 0 180px; height: 30px; background: #eee; }

  /* F5 small-range layout, the breakpoints leave 768 uncovered: 768 only */
  .grid { display: grid; grid-template-columns: 1fr 1fr; }
  .grid > div { height: 30px; background: #def; }
  @media (max-width: 767px) { .grid { display: block; } }
  @media (min-width: 769px) { .grid { display: flex; } .grid > div { flex: 1; } }

  /* F6 clipped content: 320-796 */
  .btn { width: 25%; overflow: hidden; white-space: nowrap; height: 30px; background: #fed; }
  .btn .label { display: inline-block; width: 200px; }

  /* N1 decorative ribbon that sticks out at every width: never a failure */
  .card { position: relative; width: 50%; height: 60px; margin: 12px; background: #f6f6f6; }
  .ribbon { position: absolute; top: -10px; right: -10px; width: 40px; height: 20px; background: #f99; }

  /* N2 horizontal scroller: wide content, scrollable on purpose */
  .scroller { overflow-x: auto; white-space: nowrap; }
  .scroller .strip { display: inline-block; width: 1000px; height: 20px; background: #9cf; }

  /* N3 truncation with an ellipsis: intended */
  .btn2 { width: 25%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; height: 30px; }

  /* F7 vertical clipping: two chips wrap into a 40px box that hides overflow: 320-599 */
  .teaser { width: 50%; height: 40px; overflow: hidden; background: #efe; }
  .chips { display: flex; flex-wrap: wrap; }
  .chips > span { flex: 0 0 150px; height: 25px; background: #cec; }

  /* N4 visually hidden text for screen readers */
  .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
</style>
</head>
<body>
  <section><div class="promo"></div></section>
  <section class="layout"><div class="sidebar"><div class="badge-table"></div></div><div class="main"></div></section>
  <section class="toolbar"><div class="logo"></div><div class="search"></div></section>
  <section><nav class="nav"><a href="#">One</a><a href="#">Two</a><a href="#">Three</a><a href="#">Four</a></nav></section>
  <section class="grid"><div></div><div></div><div></div></section>
  <section><div class="btn"><span class="label">Add to basket</span></div></section>
  <section><div class="card"><div class="ribbon"></div></div></section>
  <section class="scroller"><span class="strip"></span></section>
  <section><div class="btn2">A long product name that is cut off with an ellipsis on purpose</div></section>
  <section><span class="sr-only">Opens in a new window, with a long label for screen readers</span></section>
  <section><div class="teaser"><div class="chips"><span></span><span></span></div></div></section>
</body>
</html>
```

### 12.2 Expected results (Chromium, default options)
| Type | Elements | Widths |
|---|---|---|
| `viewport-protrusion` | `section:nth-of-type(1) > div.promo` | 320–399 |
| `clipped-content` (`#x`) | `section:nth-of-type(6) > div.btn` | 320–796 |
| `clipped-content` (`#y`) | `section:nth-of-type(11) > div.teaser` | 320–599 |
| `collision` | `section.toolbar:nth-of-type(3) > div.logo:nth-of-type(1)` and `section.toolbar:nth-of-type(3) > div.search:nth-of-type(2)` | 320–419 |
| `wrapping` | `section:nth-of-type(4) > nav.nav > a:nth-of-type(4)` | 540–719 |
| `element-protrusion` | `section.layout:nth-of-type(2) > div.sidebar:nth-of-type(1) > div.badge-table` | 768–956 |
| `small-range` | `section.grid:nth-of-type(5)` | 768 |

All seven are confirmed, none is resize-only, and nothing is reported for N1–N4. The breakpoints are 768 and 769. The `wrapping` failure that the grid's third child would get at 768 is removed by the `small-range` rule (AC2.4). AC4.3 and AC4.4 give the culprits that must appear; other confirmed culprits may appear too, and Phase 4 records the full list in §12.3.

### 12.3 Checked during planning
On Dec 14, 2026, a 240-line prototype of §6.4–§6.6 ran on this fixture with Playwright 1.63 and Chrome for Testing 153, headless, on a 2-core Linux VM:
- It found exactly the seven failures and ranges of §12.2, and nothing on N1–N4. It took 110 renders (73 sampled widths, plus bisection and the small-range scan) in 4.2 seconds.
- `clientWidth` equalled the viewport width at 1440, because headless Chromium hides scrollbars.
- Measuring clipping with the integer `scrollWidth` gave 320–793 instead of 320–796; sub-pixel measurement fixed it (CLAUDE.md, Known gotchas).
- Before `min-width: 0` was added to the sidebar, the badge never stuck out: flex items don't shrink below their content by default.
- Without the small-range rule, the grid's third child was also reported as `wrapping` at 768, a duplicate of the same root cause.
- A 57-line culprit prototype switched declarations off through `CSS.setStyleTexts` and restored them: `.promo { min-width: 400px }` (line 13) and `.badge-table { width: 240px }` (line 18) were confirmed, `.promo { width: 100% }` wasn't, and every failure came back after the restore.
- The prototype read breakpoints through the CSSOM. The CDP path of §6.3 and the Firefox and WebKit results are first checked in Phases 1 and 3.
- Phase 3's implementation (Playwright 1.66, Chromium 160, Firefox 162 and WebKit 27.2, headless, on a 4-core Linux VM) found the same seven failures and ranges in all three engines, all confirmed. It took 116 renders: the prototype's 110, plus 6 at the failures' middle widths, where §4.4 measures each detail (768 was already collected). A Chromium run took about 9 s: about 4 s of renders (34 ms each, 25 ms of it the two-frame wait) and about 4 s of fresh-load confirmations, mostly `--settle 500` on each of 7 loads. Firefox took about 17 s and WebKit about 18 s.
- Phase 4's culprit checks on the demo fixture, in Chromium 160 with ADR 0005. Confirmed: `.teaser { height: 40px }` and `.teaser { width: 50% }` (line 56), `.btn { width: 25% }` (41), `.btn .label { width: 200px }` (42), `.promo { min-width: 400px }` (13) and `.badge-table { width: 240px }` (18). The failure stayed without `.promo { width: 100% }`, `.btn { height: 30px }` or `.btn { white-space: nowrap }`. Switching off the heights of `.promo`, `.badge-table`, `.logo`, `.search` and `.chips > span`, the widths of `.logo` and `.search`, or `.chips > span { flex: 0 0 150px }` only hid an empty box, so those are `not-the-cause` too, and the toolbar overlap has no confirmed culprit. The small-range failure's note is AC4.4's. With culprits, a run took about 10 s, and screenshots of the seven failures added about half a second, in all three engines.

If the final implementation differs on any value above, record the evidence in PROGRESS and update §12 in a `docs:` commit, together with the test.

### 12.4 `test/e2e.test.ts` (runs in CI)
1. Run `cli.main` with `check fixtures/demo.html --write json=<tmp>/r1.json --write html=<tmp>/html --write markdown=<tmp>/r.md`.
2. Expect the seven failures of §12.2 with their exact ranges, all confirmed, the culprits of AC4.3 and AC4.4, counts `{"pages": 1, "failures": 7, "resize_only": 0}`, verdict `failures`, and exit code 1.
3. Expect `<tmp>/html/index.html` to exist with seven screenshots in `shots/`, and the Markdown's first line to be `<!-- layoutsweep-report -->`.
4. Run again into `r2.json`, and expect it to equal `r1.json` apart from `seconds` (AC3.4).
5. Expect no `[data-layoutsweep]` element and no edited stylesheet left in the page after the run (AC5.2, AC4.2).

### 12.5 The Action on the playground repo (manual, Phase 7)
`nahoomg/layoutsweep-playground` holds a small page with no failures, `site/index.html`, that includes a full-width `.promo` banner, and the usage workflow of §4.7, which serves `site/` with `python3 -m http.server 8080` and points at `nahoomg/layoutsweep@<the Phase 7 branch SHA>`. On main the job passes. A PR that adds `.promo { min-width: 400px }` must fail the job, put the report in the job summary, upload the artifact, and post one comment listing one `viewport-protrusion` from 320 to 399. A second commit to the PR must update that comment, not add another.
