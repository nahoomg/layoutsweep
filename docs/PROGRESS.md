# Progress log

Append one entry per session, newest at the bottom. Keep each entry short and factual.

## Template

### YYYY-MM-DD — Phase N: title — session K
- **Done:** what was completed, with commit hashes.
- **Verification:** commands run, and whether they passed.
- **Decisions and why:** anything decided that isn't already in SPEC or an ADR.
- **Deviations from the spec:** what differs, and why.
- **Open issues:** bugs, risks or questions for the human.
- **Quota:** whether the session ended because of Claude plan limits.
- **Exact next step:** the first thing the next session should do.

## Log

### 2026-12-14 — Bootstrap: the handoff files — session 1
- **Done:** created the 15 files of handoff.md and committed them as `docs: add spec, plan and agent config` (8bec4da), in a Claude Code cloud session. No Phase 0 task was started.
- **Verification:** each file compared byte for byte with its block in handoff.md (15 of 15 identical); `.claude/settings.json` parses; both hooks pass `bash -n` and are committed as 100755; the pushed branch holds the same 15 files.
- **Decisions and why:** none.
- **Deviations from the spec:** the first commit is on `claude/new-session-9ix7cf`, not `main`: the cloud checkout already existed on that branch, so `git init -b main` was skipped. `nahoomg/layoutsweep` already existed on GitHub (public, empty), and this first push made `claude/new-session-9ix7cf` its default branch, because `main` didn't exist.
- **Open issues:**
  - Phase 0's `gh repo create … --push` will fail because the repo exists. If `main` still doesn't exist, create it from this branch with `git push -u origin main` and make it the default branch before any PR: `gh pr create` targets the default branch.
  - Cloud sessions can't run the phases as written: Playwright's download hosts (`cdn.playwright.dev`, `playwright.download.prss.microsoft.com`, `playwright.azureedge.net`) are blocked; the container has Node 22.23.5, pnpm 10.28.0 and Playwright 1.63.0 with Chromium only; `gh pr …` is refused (only `gh api` works); pushes go only to the session's `claude/…` branch unless the human allows another.
  - For the first session's list of contradictions:
    1. AC6.6 bans "verified" in every report, but `culprits[].result` can be `unverified` (AC4.2, §4.4).
    2. §4.4's and §4.5's examples break the sort rule and the 20-row limit. Sorted by first width then ID, a `clipped-content` failure comes first and the viewport protrusion 4th, so its screenshot is `04-viewport-protrusion.png` and it isn't the Markdown table's first row; a page with 7 failures shouldn't print "…and 4 more".
    3. AC1.5 (each width collected at most once per page load) conflicts with §6.8's proof and §6.7's `sweepPage` confirmation, which collect the middle width again.
    4. §4.3 implies the `#x` and `#y` suffixes only when both axes clip; §6.5 and §12.2 use them for every `clipped-content` failure.
    5. npm on 2026-12-14: Playwright 1.66.0, TypeScript 7.0.2 and Vitest 5.1.2 match §8.1, but Biome's latest is 2.6.11 (latest 2.5.x: 2.5.15, so `pnpm add` won't install a 2.5.x as §8.3 says) and pnpm's is 12.29.0 (12.0.0 shipped 2026-08-26; latest 11.x: 11.29.1).
- **Quota:** not limited.
- **Exact next step:** check that `main` exists and is the default branch (create it from this branch if not), then start a fresh session in plan mode and paste handoff.md's first-session prompt.

### 2026-12-14 — Phase 0: repo, scaffold, CI and the demo fixture — session 1
- **Done:** decisions (dd3e01a), build config (f3da574), CI (4ea8505), CLI basics (6522a2b), fixture and premise test (ca9c037), license and docs (44ee3b6). The human asked for every phase in one cloud session, so all phases land as commits on `claude/new-session-9ix7cf` instead of one branch and PR per phase.
- **Verification:** `pnpm check` exits 0 (2 test files, 4 tests). `node dist/cli.js version` prints `layoutsweep 0.1.0 (playwright 1.66.0)`; an unknown command exits 2. `pnpm vitest run test/fixture.test.ts`: 1 passed. Versions here: Node 22.23.5, pnpm 11.29.1, Playwright 1.66.0 with Chromium 160.0.8195.19, Firefox 162.0 and WebKit 27.2.
- **Decisions and why:** SPEC §11 as recorded there. The session moved to a personal cloud environment, `layoutsweep`, that allows `cdn.playwright.dev` and `playwright.download.prss.microsoft.com`, so all three browsers install. Actions pinned to their latest releases: checkout v7.0.1, pnpm/action-setup v6.1.1, setup-node v7.2.0 (upload-artifact v7.0.2 for Phase 7).
- **Deviations from the spec:** none in the code. Biome 2.5 prints an info note that `"recommended": true` is deprecated; the spec's config is kept.
- **Open issues:** human steps not done: push `main` and make it the default branch, allow merge commits only, protect `main` once CI has passed, and reserve the npm name (SPEC §10). CI hasn't run: it triggers on pull requests and pushes to `main` only.
- **Quota:** not limited.
- **Exact next step:** Phase 1.

### 2026-12-14 — Phase 1: browser setup, the collector, selectors and breakpoints — session 1
- **Done:** `feat(browser)` (1e2ae38), `feat(collect)` (29a8c11), `feat(breakpoints)` (3b3ca87), `test: record demo fixture snapshots` (bf1304c). Tests for AC1.1–AC1.7 and AC8.1; the collector and AC1.2 run in all three engines.
- **Verification:** `pnpm check` exits 0 on each of the four commits, run in a clean worktree (27 tests in 6 files at the last one). `pnpm record-snapshots` writes 20 files. A mutation check, `resize()` waiting one frame instead of two, makes the AC1.5 test fail 3 times out of 3.
- **Decisions and why:**
  - CDP media queries work on an already loaded page: a late `DOM.enable` and `CSS.enable` still returns every `CSSMedia` (cross-origin, nested, `<link media>`, `@import` media) and a `styleSheetAdded` event per sheet. So `readMediaTexts` opens a short CDP session after load, and `sweepPage` can use CDP in Chromium too.
  - The per-load width cache is the `Sampler` class in `src/sweep.ts`, since the sweep owns it; the AC1.5 test needs it now. The rest of `sweep.ts` comes in Phase 3.
  - Clip overflow leaves out `position: fixed` descendants, which an ancestor's overflow doesn't clip, and measures text only inside an element that hides overflow (the only place it counts).
  - `engineOf` falls back to the user agent, because `context.browser()` is null for persistent contexts that `sweepPage` may get.
  - A launch error about missing system libraries is exit 3 with `npx playwright install-deps <browser>`, not an internal error. `--channel` with Firefox or WebKit is a usage error.
  - `toUrl` keeps http(s) and file URLs, treats anything without a scheme as a local path, and refuses other schemes with exit 2.
  - The AC8.1 test builds `src/` into `node_modules/.cache/layoutsweep-build-*` and launches from a fresh Node process, because Playwright reads `PLAYWRIGHT_BROWSERS_PATH` when it's imported.
- **Deviations from the spec:** none.
- **Open issues:** none new.
- **Quota:** not limited.
- **Exact next step:** Phase 2, the detectors on the recorded snapshots.

### 2026-12-14 — Phase 2: the detectors — session 1
- **Done:** `feat(detect): add references and the protrusion detectors` (10734d9), `docs: treat inline boxes as text in collision and wrapping` (956be34, ADR 0004), `feat(detect): add the collision, wrapping and clipped-content detectors` (2512adf). Tests for AC2.1–AC2.4 and AC2.6–AC2.8, and the narrow-screen reference.
- **Verification:** `pnpm check` exits 0 on each of the three commits in a clean worktree (41 tests at the last one). `pnpm vitest run test/detect.test.ts`: 14 tests in about 0.3 s, with no browser. On the 20 recorded snapshots, `detect()` gives exactly the failures of SPEC §12.2 at every width, plus the grid's third child as `wrapping` at 768, which the small-range rule removes in Phase 3.
- **Decisions and why:**
  - ADR 0004: inline elements are text. The detectors as first written reported 5 collisions and 2 wrapping failures on a page with one paragraph of four links, all ordinary text wrapping. SPEC AC2.3, AC2.4, §6.5 and §6.6 now say so. The fixture's results don't change.
  - Thresholds compare with `d >= 1 - 1e-6`, so floating-point sums of exact CSS pixels can't move a boundary.
  - `References` takes the sampled snapshots by requested width and caches each selector set's answer. `widthOf` exists for tests and for `-v` logging later.
  - A relation detector reports nothing when no sampled width shows all its elements: without a reference there is nothing to compare.
  - Details print lengths to two decimals at most: "out of … by 24.5 px".
- **Deviations from the spec:** none left: the inline rule is now in the spec.
- **Open issues:** ADR 0004 gives up a little recall: a menu of plain inline links that leaves one link alone on a row isn't reported. The campaign will show whether that matters.
- **Quota:** not limited.
- **Exact next step:** Phase 3, `src/ranges.ts` and the sweep.

### 2026-12-14 — Phase 3: exact ranges, confirmation and `layoutsweep check` — session 1
- **Done:** `feat(ranges): find exact boundaries and small-range layouts` (92b785d), `feat(sweep): sweep a page and confirm failures on a fresh load` (dc384b6), `feat(cli): add check command with a summary` (585a39a), `test: check the demo fixture end to end in three browsers` (c85a6d8), `test: make the AC3.5 concurrency check independent of timing` (6d9cc80). Tests for AC2.5, AC3.1–AC3.5 and AC8.2, and the `check` usage errors and exit 3.
- **Verification:**
  - `pnpm check` in a clean worktree exits 0 on 92b785d (47 tests), 585a39a (57), c85a6d8 (62) and 6d9cc80 (62). On dc384b6 it failed once: the AC3.5 test, fixed in 6d9cc80. Two full test runs at once both pass (62 of 62).
  - `node dist/cli.js check fixtures/demo.html` prints the seven failures of §12.2 with their ranges, all confirmed, and exits 1, in about 9 s. `--browser firefox` and `--browser webkit` print the same lines, in about 17 s and 18 s (Firefox's first launch took 28 s).
  - Mutation checks: without the `wrapping` suppression, AC2.5 fails; with every failure counted as reproduced, AC3.3 fails; with pages swept one at a time, AC3.5 fails in 21 s instead of hanging.
- **Decisions and why:**
  - Confirmation loads the page once per distinct middle width, and checks every failure whose range has that middle against that one load. The check per failure is the same as §6.7's, with fewer loads.
  - A failure's detail is measured at its first range's middle width (§4.4). That costs a render per distinct middle width: 116 renders on the demo instead of the prototype's 110. §12.3 now records this, with the timings.
  - A `small-range` failure is confirmed when the fresh load shows the same arrangement of the container's children as the sweep did.
  - An `--ignore` selector the browser can't parse is a usage error (exit 2), raised by the first collect. A page that fails to load makes the run exit 3 even when another page has failures (§4.4: "a page with an error … the run exits 3").
  - Test helpers: `test/support/options.ts` (the defaults of §4.1) and `test/support/demo.ts` (the table of §12.2). AC8.2 is in its own file, `test/engines.test.ts`, so it runs in parallel with the Chromium end-to-end file. The browser-heavy tests get a 120 s timeout.
- **Deviations from the spec:**
  - `--json` and `--write` exit 2 with "not available yet" until Phase 5. The colour setting is parsed but not used yet.
  - `test/e2e.test.ts` runs §12.4 step 1 without `--write`, step 2 without culprits or counts, and step 4 (AC3.4) on `runSweep`'s result as JSON. Phase 5 moves them to the JSON report.
- **Open issues:**
  - dc384b6's AC3.5 test can fail on a busy machine. 6d9cc80 fixes it, but that one commit stays red under load: rewriting the unpushed history was refused in this session.
  - In Chromium, confirmation is half the demo's run time (7 fresh loads, each with the 500 ms settle). Running confirmations in parallel would halve it, at some risk to determinism; not done.
  - Firefox and WebKit take about twice as long as Chromium on the demo.
- **Quota:** not limited.
- **Exact next step:** Phase 4, culprits (§6.8) and screenshots (§6.9).

### 2026-12-14 — Phase 4: culprits and screenshots — session 1
- **Done:** `feat(culprit): find candidate declarations through CDP` (66a4341), `docs: count a culprit only when its elements stay visible` (2814f95, ADR 0005), `feat(culprit): prove culprits by switching them off and restoring` (0d09297), `feat(shots): outline failures and save cropped screenshots` (41cdd27), `docs: record the demo fixture's full culprit list` (72fc429). Tests for AC4.1–AC4.5, AC5.1 and AC5.2.
- **Verification:**
  - `pnpm check` in a clean worktree exits 0 on 66a4341 (64 tests), 2814f95 (64), 0d09297 (72) and 41cdd27 (75).
  - `node dist/cli.js check fixtures/demo.html` prints the culprits `demo.html:13 (.promo { min-width: 400px })` and `demo.html:18 (.badge-table { width: 240px })`, and the note "no rule applies at 768: …" on the grid, then exits 1, in about 10 s.
  - Screenshots of the demo's seven failures come out in Chromium, Firefox and WebKit, named as in §4.4's example (`shots/04-viewport-protrusion.png`).
  - Mutation checks:
    - Without the ADR 0005 guard, AC4.3 fails.
    - Without the restore, AC4.2 fails.
    - With the outlines left in place, AC5.2 fails.
    - With a 20 px margin, or a red parent outline, AC5.1 fails.
- **Decisions and why:**
  - ADR 0005: switching off `.promo { height: 40px }` empties the promo to 0 px, which AC2.7 hides, so its sideways scroll "disappeared". With the declaration off, the failure now counts as present when an element of the failure, or the one the declaration was found on, is no longer visible. AC4.2 and §6.8 say so.
  - For `clipped-content`, the extra candidates come from the collected descendants whose boxes reach at least 1 px past the padding edge. The edge is measured in the page with the computed border width. Candidates are deduplicated by their place in the stylesheet.
  - When a failure doesn't come back after a restore, its other candidates are `inconclusive` with one warning, because the page no longer shows the failure. An error in a CDP edit stops the culprit checks for that page, with a warning.
  - The small-range note is part of §6.8, so Firefox, WebKit and `--no-culprits` skip it with the rest. The skip warning appears only on pages with a confirmed failure.
  - Culprits and screenshots use the first range's middle width, or that range's first width when the failure isn't present at the middle on the swept page. The detail uses the same width.
  - Outline boxes go into `<html>`, outside `<body>`, so the collector never walks them. They use important inline styles, so page rules can't hide them, and `outline-offset: -2px`, so the outline stays inside a crop clamped at the page's edge.
  - Screenshots are taken only when `runSweep` is asked to. Phase 5's `--write html` will ask. They stay in memory until they're numbered in report order.
- **Deviations from the spec:** ADR 0005, now part of the spec. The CLI can't ask for screenshots until Phase 5.
- **Open issues:**
  - The demo's toolbar overlap has no confirmed culprit. Its boxes are empty, so without a width or height they have no area (ADR 0005).
  - If the human wants a culprit on that line, giving `.logo` and `.search` some text would do it. But the fixture's line numbers are part of AC4.3, so the text must go in the body, not the styles.
- **Quota:** not limited.
- **Exact next step:** Phase 5, the reports, exit codes and the library API.

### 2026-12-14 — Phase 5: reports, exit codes and the library API — session 1
- **Done:**
  - `feat(report): render text and JSON reports` (5843106).
  - `feat(report): render HTML and Markdown reports` (11b7a48).
  - `feat(cli): add output options, the fail-on policy and exit codes` (5f1eda6).
  - `feat: export sweepUrl and sweepPage` (75054ca).
  - `test: drop an unused import from the sweep tests` (487f89a).
  - `docs: record redaction, sweepUrl errors and the screenshot line` (8f496f3, ADR 0006).
  - Tests for AC6.1–AC6.7, the redaction test, and SPEC §12.4 steps 1–5.
- **Verification:**
  - `pnpm check` in a clean worktree exits 0 on 5843106 (79 tests), 11b7a48 (87), 5f1eda6 (97) and 75054ca (102).
  - `node dist/cli.js check fixtures/demo.html --write html=DIR --write markdown=FILE` exits 1 in about 10 s; `ls DIR/shots | wc -l` gives 7, and the Markdown's first line is `<!-- layoutsweep-report -->`. The HTML report was opened in Chromium and read as intended.
  - Mutation checks:
    - With scrubbing turned off, the redaction test fails.
    - Without the viewport restore in `sweepPage`, AC6.7 fails.
    - Adding an external image to the HTML report is caught by AC6.3's request check, which a test also runs.
- **Decisions and why:**
  - Every format renders from one JSON report object (`Report` in `src/types.ts`). The text report changed only in being built from it, and in colour for a terminal.
  - The JSON keeps lists of numbers on one line (`"ranges": [[320, 399]]`), as in §4.4's example. Golden files in `test/golden/` are skipped by Biome, so its JSON formatter doesn't rewrite them.
  - Colour follows no-color.org: an empty `NO_COLOR` doesn't turn it off.
  - Markdown: a failure without a confirmed culprit or note shows `—`. Resize-only failures and warnings get one line each under the table. Page text outside code spans has `<` and `&` escaped, and pipes in cells are escaped.
  - The screenshot line names the Action's artifact only when `LAYOUTSWEEP_ARTIFACT` is set (SPEC §4.5, §4.7). Without it, a run that writes the HTML report says "Screenshots are in the HTML report.", so a local or hand-made workflow isn't sent to an artifact that doesn't exist.
  - The HTML report escapes all page text, uses no `id` attributes (failure IDs contain spaces), and loads screenshots eagerly, so every image is fetched while the page is open. It follows the system's dark mode.
  - ADR 0006: cookie and header values of at least 4 characters, `Bearer`-style credentials and their URL-encoded forms are scrubbed from page text before rendering, and from every printed or written text. `-v` names the cookies and headers with `[redacted]` values.
  - `sweepUrl` throws `EnvironmentError` when the page doesn't load, instead of returning a page with `error` set, so a test can't pass on a page that never loaded (SPEC §4.2).
  - `sweepPage` takes its default height from the page's viewport, attaches its CDP session after load (Chromium sends every sheet's header on `CSS.enable`), and restores the viewport in a `finally`. On the demo fixture it finds the same seven failures and the same culprits in about 6 s.
  - A `--write` output that can't be written exits 3 with the path and the reason (SPEC §4.9). Files are written after the report is printed, and their directories are created.
- **Deviations from the spec:** the four clarifications above, now in SPEC §4.2, §4.5, §4.7, §4.9 and §7 (ADR 0006).
- **Open issues:**
  - `--write html=DIR` doesn't delete screenshots left in `DIR/shots/` by an earlier run with more failures. The new `index.html` doesn't link them. layoutsweep doesn't delete files it didn't write in this run.
  - The Action (Phase 7) must set `LAYOUTSWEEP_ARTIFACT=layoutsweep-report` for the PR comment's screenshot line.
- **Quota:** not limited.
- **Exact next step:** Phase 6, `diff`, `demo` and the README.

### 2026-12-14 — Phase 6: `diff`, `demo` and the README — session 1
- **Done:**
  - `feat(diff): compare base and head failures` (4d99cd7).
  - `feat(demo): sweep the bundled fixture and check the results` (677f456).
  - `docs: write the README` (440961d).
- **Verification:**
  - `pnpm check` exits 0 on the tree of 677f456 (18 test files, 120 tests), and in a clean worktree of 4d99cd7 (17 files, 113 tests). 440961d changes only the README, its images and a script; lint and the type check pass on it.
  - `node dist/cli.js demo; echo "exit $?"`: the seven failures of §12.2 with their culprits, `HTML report: /tmp/layoutsweep-demo-…/index.html`, and `exit 0`, in 10.3 s.
  - The fixture on `python3 -m http.server 8001` and a copy without `min-width: 400px` on 8002, then `node dist/cli.js diff --base http://127.0.0.1:8001 --head http://127.0.0.1:8002 --path /demo.html`: six `existing`, F1 `fixed` (its culprit at `http://127.0.0.1:8001/demo.html:13`), no `new`, `0 new layout failures on 1 page, 6 existing, 1 fixed`, and exit 0. The Markdown report says "no new layout failure found at 111 widths" and "Also in the full report: 6 existing, 1 fixed."
  - Mutation checks: with ranges that must overlap by more than one width, `AC7.1 any overlapping range makes a failure existing` fails; with `--fail-on new` counting existing failures, both AC7.2 tests fail. The originals were restored and compared with `cmp`.
- **Decisions and why:**
  - `diff` runs one sweep over every base path and then every head path, in one browser with `--concurrency`, and pairs the pages afterwards, so both sites get the same options and the same browser build. A pair where either page failed to load has that error and no failures (exit 3); the base page's warnings are kept with a `base: ` prefix.
  - Failures match by ID (type, selectors and, for clipped content, the axis) and an overlap of any of their ranges; ranges that share one width overlap. A `fixed` failure keeps its base culprits and screenshot, so the report shows the declaration and the picture of what went away. `counts.failures` counts the head's failures only.
  - In `diff`, the text report adds a status column and the HTML report a badge per failure. A page whose failures are all `fixed` says "no layout failure found at N widths"; in the Markdown report, a page with existing failures but no new ones says "no new layout failure found at N widths" instead, so the comment never implies the page is clean.
  - `--path` gets a leading `/` when it lacks one, and the site's own path is kept (`--base https://x.example/app` and `--path /pricing` sweep `https://x.example/app/pricing`). `check` rejects `--base`, `--head` and `--path`; `diff` rejects URLs and `--urls-file`.
  - The demo's check (`src/demo.ts`) compares the seven failures and ranges of §12.2, the absence of resize-only failures, AC4.3's three declarations and AC4.4's note, and prints one line per difference after "the demo didn't reproduce; please open an issue". Other confirmed culprits may appear, as §12.2 allows.
  - The README's screenshots come from `scripts/readme-images.mjs`, which runs `sweepPage` on the fixture at device scale factor 2. Its quick start installs the package before running `npx playwright install chromium`, because outside a project npx can fetch a Playwright whose browser build layoutsweep doesn't use; the README also shows `npx playwright@<version> install chromium` with the version that `layoutsweep version` prints.
- **Deviations from the spec:** two clarifications, now in SPEC: the demo prints the path of `index.html` in its temporary directory, the file to open, rather than the directory (§4.8); and the Markdown line counting existing and fixed failures appears only when there is at least one (§4.5).
- **Open issues:**
  - Human step: write `campaign/pages.txt` with the 50 pages of SPEC §9.3.
  - The README says the package is pre-release, with build-from-source steps. Remove that note when v1.0.0 is on npm, and replace the GIF placeholder in Phase 8.
  - `diff` sends the same `--cookie` and `--header` values to both sites. Sites that need different credentials can't be compared yet.
- **Quota:** not limited.
- **Exact next step:** Phase 7, the GitHub Action and the release workflow.

### 2026-12-14 — Phase 7: the GitHub Action and the release workflow — session 1
- **Done:**
  - `feat(action): add composite action with summary, artifact and verdict` (86cd6e8).
  - `feat(action): add sticky PR comment and pull_request_target guard` (f3a45a3).
  - `fix(action): quote the github-token input's description` (35a4d00): an unquoted `pull-requests: write` in f3a45a3 made `action.yml` invalid YAML. Found by parsing every YAML file before the next commit; fixed in its own commit instead of rewriting history.
  - `ci: test the action against the demo fixture` (cf441d8).
  - `build: add the release workflow with npm staged publishing` (da08a72).
- **Verification:**
  - `pnpm check` exits 0 with the action's tests (19 test files, 130 tests). The later commits change only YAML; the action tests (10) pass on each, and every YAML file in the repository parses.
  - `bash action/run.sh build` on a clean copy of the repository (no `node_modules`, no `dist`): pnpm 11.29.1 through npx installs and builds, and `playwright install --with-deps chromium` succeeds; exit 0 in 12 s.
  - The tests run `run.sh sweep` against a fresh build laid out as the Action has it, on a local `node:http` server: check and diff runs, the job summary, the outputs, the artifact's directory, quoted `args`, and invalid inputs. `comment.sh` runs with a fake `gh` on PATH that records its calls.
  - The release workflow's version check, run locally: tag `v0.1.0` passes, `v1.0.0` fails with the error. Its notes step, taken from the parsed YAML, extracts a sample changelog's 1.0.0 section.
  - Mutation checks: matching comments from any author, missing the `HTTP 403` case, or a guard that doesn't exit each make a test fail. The originals were restored and compared with `cmp`.
  - Not run here: the `action-test` job, which runs on pull requests (none is open), and the playground check of §12.5.
- **Decisions and why:**
  - The Action runs pnpm through `npx` at the version in its own `packageManager` field. pnpm/action-setup v6.1.1 joins `package_json_file` onto `GITHUB_WORKSPACE`, so it can't read the action's `package.json` by absolute path, and with a `version` input it throws "Multiple versions of pnpm specified" when the calling repository's `packageManager` names another version (src/install-pnpm/run.ts). Inside a composite action used by other repositories, that would break for most of them.
  - `run.sh sweep` always exits 0 and passes the exit code on as an output, so the summary, artifact and comment steps run after a failing sweep; the last step exits with it.
  - `args` is split like shell words by `xargs`, without being evaluated, and is never printed, because it can hold `--cookie` and `--header` values (SPEC §7).
  - Any failure to comment warns and continues, not only a 403, so the job's result is always layoutsweep's. The comment found is the first one by a `Bot` user whose body starts with the marker, so a person quoting the marker is never edited.
  - The guard is the first step, so nothing is installed or run on `pull_request_target`.
  - A test checks that every action used in `action.yml` and the workflows is pinned to a full commit SHA, with its version in a comment.
- **Deviations from the spec:** three, now in SPEC: pnpm through `npx` (§4.7 step 2); every comment failure warns (§4.7 step 6); the release workflow installs Firefox and WebKit as well as Chromium, because `pnpm check` runs the cross-browser tests and would fail without them (§8.8).
- **Open issues:**
  - Human step: create `nahoomg/layoutsweep-playground` and run the manual check of SPEC §12.5 (AC10.4), pointing at `nahoomg/layoutsweep@<a commit SHA on this branch>`. Record the links here.
  - The `action-test` and `ci` workflows have never run: both trigger on pull requests, and `main` doesn't exist yet. The first pull request will run them.
  - `npm stage publish` and trusted publishing are untested: npm commands are denied to Claude, and the trusted publisher doesn't exist yet (SPEC §10).
  - A comment posted with a personal access token belongs to a user, not a bot, so the next run doesn't find it and posts another. The default `github.token` avoids that.
  - Two uses of the Action in one job upload two artifacts named `layoutsweep-report`, which upload-artifact refuses.
  - The Action leaves Node 26 on the PATH for the steps after it (the README says so).
- **Quota:** not limited.
- **Exact next step:** human steps: create `main` from this branch and make it the default, open a pull request so `ci` and `action-test` run, then do the playground check. Phase 8 starts after that.
