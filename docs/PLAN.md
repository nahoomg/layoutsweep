# layoutsweep: phase plan

Each phase fits in one fresh Claude Code session. Run `/ship-phase <N>`.

**Order:** 0 → 1 → 2 → 3 → 4 → 5 → 6 → 7 → 8. Each phase builds on the one before it. Phases 4 and 5 touch different modules and could run at the same time in separate worktrees (4 ∥ 5); on the Pro plan, run them one after another anyway.

**Every phase ends the same way:**
1. `pnpm check` passes.
2. The phase's verification commands have run, and their output is in the PR.
3. The reviewer subagent finds no correctness gaps.
4. A PR is open.
5. PLAN and PROGRESS are updated.

Each `feat` commit includes the tests for what it adds. "The fixture" means `fixtures/demo.html` (SPEC §12.1).

---

## Phase 0: repo, scaffold, CI and the demo fixture
**Goal:** a public repo that lints, type-checks, builds and tests green on Node 22, 24 and 26 with three browsers in CI, with the fixture in place and its premise proven, and the npm name reserved.

**Tasks**
- [x] Record the SPEC §11 decisions on main as `docs: resolve open decisions` (first-session prompt), before creating the repo. Replace `<owner>` and `<owner-name>` in every doc with the values from `gh api user`.
- [x] Check prerequisites and record the versions in PROGRESS: `node --version`, `pnpm --version` (11.x), `gh auth status`.
- [ ] Create the repo: `nahoomg/layoutsweep` already exists (public), so push main with `git push -u origin main` instead of `gh repo create … --push`.
- [ ] Allow merge commits only: `gh repo edit --enable-merge-commit --enable-squash-merge=false --enable-rebase-merge=false --delete-branch-on-merge`.
- [ ] `git switch -c phase-0-scaffold`
- [x] `package.json` as SPEC §8.3, with the dependencies added through `pnpm add` and `pnpm add -D` so the lockfile records them; `tsconfig.json` and `tsconfig.build.json` as §8.4; `biome.json` as §8.5; `vitest.config.ts` as §8.6; `.github/workflows/ci.yml` as §8.7, with every action pinned to a commit SHA looked up as §8.1 describes. Then `pnpm exec playwright install --with-deps chromium firefox webkit`.
- [x] `src/errors.ts` (`LayoutsweepError` with `UsageError` (2), `EnvironmentError` (3) and `InternalError` (4)), `src/cli.ts` (`main(argv): Promise<number>`, `node:util` `parseArgs`, the `version` command, usage errors that exit 2), and `src/index.ts` with the exported types only.
- [x] `fixtures/demo.html`, exactly as SPEC §12.1.
- [x] `test/fixture.test.ts`, test `premise: the fixture's widest layout is clean and 320 scrolls sideways`. With plain Playwright and no layoutsweep code: at 1440, the page doesn't scroll sideways, the badge is inside the sidebar, the logo and search don't overlap, the four nav links share one row, the grid's three children share one row, and neither the button's nor the teaser's content reaches past its box. At 320, the page scrolls sideways. This proves the premise: at desktop width the fixture looks fine.
- [x] Docs and repo files:
  - LICENSE: MIT, 2026, with the owner name of SPEC §11
  - README stub: a one-sentence pitch and status "in development"
  - CONTRIBUTING.md
  - CHANGELOG.md: Keep a Changelog, with an `Unreleased` section
  - `.editorconfig`
- [ ] Human step: reserve the npm name as SPEC §10 describes, and record `npm view layoutsweep version` in PROGRESS.
- [ ] Push, open the PR, and wait for CI to pass.
- [ ] Protect main once CI has passed once:
  ```bash
  gh api -X PUT "repos/{owner}/{repo}/branches/main/protection" --input - <<'EOF'
  {"required_status_checks":{"strict":true,"contexts":["ci"]},"enforce_admins":true,"required_pull_request_reviews":null,"restrictions":null,"allow_force_pushes":false,"allow_deletions":false}
  EOF
  ```

**Acceptance criteria**
- `pnpm check` exits 0 locally, and CI is green on the PR for Node 22, 24 and 26.
- `node dist/cli.js version` prints `layoutsweep 0.1.0 (playwright 1.66.x)`.
- An unknown command prints usage to stderr and exits 2.
- The premise test passes.
- main requires the `ci` check, and the repo allows merge commits only.
- `npm view layoutsweep version` prints `0.0.0`.

**Tests to add:** in `test/cli.test.ts`, `version prints the version and the Playwright version` and `an unknown command exits 2`; in `test/fixture.test.ts`, the premise test.

**Verification (expected output)**
- `pnpm check`: exits 0.
- `node dist/cli.js version`: `layoutsweep 0.1.0 (playwright 1.66.…)`.
- `pnpm vitest run test/fixture.test.ts`: `1 passed`.
- `gh api "repos/{owner}/{repo}/branches/main/protection" --jq .required_status_checks.contexts`: `["ci"]`.

**Planned commits**
1. `build: add package, TypeScript, Biome and Vitest config`
2. `ci: add a Node 22-26 test matrix with three browsers`
3. `feat(cli): add version command, typed errors and usage handling`
4. `test: add the demo fixture and prove its premise`
5. `docs: add license, readme stub, contributing guide and changelog`

---

## Phase 1: browser setup, the collector, selectors and breakpoints
**Goal:** layoutsweep can load any page the same way every time, collect a snapshot at any width, and list the page's breakpoints. Tue Feb 16 is raceproof's launch day: keep this session short.

**Cites:** SPEC §3.2 F1 and AC8.1, §6.1–§6.4, §9.2.

**Tasks**
- [ ] `src/browser.ts`: launch (with the missing-browser error of AC8.1), contexts with headers, cookies and the no-animation init script, loading with `--wait`, `--settle` and `--timeout`, and `resize(page, width)` with the two-frame wait.
- [ ] `src/types.ts` and `src/collect.ts` (§6.4), with the selector algorithm.
- [ ] `src/breakpoints.ts`: the pure parser (the table of §6.3), the CSSOM walk, the CDP path for Chromium, and `sampledWidths`.
- [ ] `scripts/record-snapshots.mjs` and the snapshots of §9.2.

**Acceptance criteria:** AC1.1–AC1.7, AC8.1.

**Tests to add:**
- `AC1.1 loads http and file URLs, and a 404 exits 3`
- `AC1.2 animations are off before page scripts run`: a page with a CSS animation whose own inline script records `getComputedStyle(...).animationDuration` at first run, which must read `0s`
- `AC1.3 sampled widths for the fixture`
- `AC1.4 parses every row of the breakpoint table`, `AC1.4 reads a cross-origin stylesheet's media queries through CDP`, `AC1.4 walks the CSSOM in Firefox and WebKit and warns about cross-origin sheets`
- `AC1.5 waits two frames and collects each width once`
- `AC1.6 skips head, script, style, template, noscript, svg children and ignored elements, and stops at the limit`
- `AC1.7 builds the fixture's selectors`, including the id rule and `CSS.escape`
- `AC8.1 selects browsers and reports a missing one with the install command`

**Verification (expected output)**
- `pnpm check`: exits 0.
- `pnpm record-snapshots`: writes 20 files to `test/snapshots/`.

**Planned commits**
1. `feat(browser): launch, set up and load pages`
2. `feat(collect): collect element boxes, styles and selectors`
3. `feat(breakpoints): read and parse media query breakpoints`
4. `test: record demo fixture snapshots`

---

## Phase 2: the detectors
**Goal:** five of the six detectors, as pure functions, proven on recorded snapshots without a browser. The small-range detector needs the scan of Phase 3.

**Cites:** SPEC §3.2 F2 (except AC2.5), §6.5, ADR 0001.

**Tasks**
- [ ] `src/detect.ts`: references per element set (§3.1) built from the sampled snapshots, and the detectors for `viewport-protrusion`, `element-protrusion`, `collision`, `wrapping` and `clipped-content`, with the details of §6.5.
- [ ] Synthetic snapshot builders in `test/support/snapshots.ts` for the cases the fixture doesn't cover.

**Acceptance criteria:** AC2.1–AC2.4, AC2.6–AC2.8.

**Tests to add:**
- `AC2.1 the promo at 359`, `AC2.1 nothing when an ancestor clips and fits the viewport`, `AC2.1 nothing unless the page scrolls sideways`
- `AC2.2 the badge at 768 and 956 but not at 767 or 957, and never the ribbon`, `AC2.2 fixed elements, inline and contents parents are excluded`
- `AC2.3 logo and search at 419, not at 420`
- `AC2.4 the nav at 600, and not as 2+2 at 400`
- `AC2.6 the button at 796 but not 797, the teaser at 599 but not 600`, `AC2.6 ellipsis, line clamp and legacy clip are excluded`
- `AC2.7 invisible elements never take part`
- `AC2.8 the detectors import nothing from playwright and run on snapshots`
- `reference for an element that exists only on narrow screens`

**Verification (expected output)**
- `pnpm check`: exits 0.
- `pnpm vitest run test/detect.test.ts`: passes in under 2 seconds, with no browser launched.

**Planned commits**
1. `feat(detect): add references and the protrusion detectors`
2. `feat(detect): add the collision, wrapping and clipped-content detectors`

---

## Phase 3: exact ranges, confirmation and `layoutsweep check`
**Goal:** `layoutsweep check fixtures/demo.html` prints the seven failures of SPEC §12.2 with their exact ranges, all confirmed, in all three browsers. This is the magic moment.

**Cites:** SPEC §3.2 AC2.5, F3, AC8.2, §6.6, §6.7, §12, ADR 0003.

**Tasks**
- [ ] `src/ranges.ts`: bisection and the small-range scan (§6.6), pure over a presence callback.
- [ ] `src/sweep.ts`: one page from breakpoints to confirmation (§6.6, §6.7), including the `wrapping` suppression of AC2.4.
- [ ] Concurrency across pages (AC3.5).
- [ ] `cli check` with a short summary: one line per failure with its type, selectors and ranges. The full reports come in Phase 5.
- [ ] `test/e2e.test.ts`, steps 1, 2 (without culprits) and 4 of SPEC §12.4.

**Acceptance criteria:** AC2.5, AC3.1–AC3.5, AC8.2.

**Tests to add:**
- `AC2.5 the grid at 768 only`
- `AC3.1 bisection finds exact boundaries`, with a fake presence function; `AC3.1 a failure present at max extends to max`
- `AC3.2 the demo fixture gives the expected ranges`
- `AC3.3 a layout computed only on load is resize-only`
- `AC3.4 two runs give the same JSON`
- `AC3.5 two pages at once keep the command-line order`
- `AC8.2 the demo fixture gives the same ranges in Firefox and WebKit`

**Verification (expected output)**
- `pnpm check`: exits 0.
- `pnpm build && node dist/cli.js check fixtures/demo.html; echo "exit $?"`: the seven failures of §12.2 with their ranges, then `exit 1`.

**Planned commits**
1. `feat(ranges): find exact boundaries and small-range layouts`
2. `feat(sweep): sweep a page and confirm failures on a fresh load`
3. `feat(cli): add check command with a summary`
4. `test: check the demo fixture end to end in three browsers`

---

## Phase 4 (∥ 5): culprits and screenshots
**Goal:** in Chromium, each confirmed failure names the CSS declaration behind it, proven by switching it off, and every confirmed failure has a screenshot.

**Cites:** SPEC §3.2 F4, F5, §6.8, §6.9.

**Tasks**
- [ ] `src/culprit.ts`: the CDP setup, candidates, the proof with restore and re-check, sources and lines, and the small-range message.
- [ ] `src/shots.ts`: outlines, the cropped screenshot, and cleanup.
- [ ] Wire both into `sweep` at each confirmed failure's middle width.
- [ ] Record the fixture's full culprit list in SPEC §12.3 in a `docs:` commit.

**Acceptance criteria:** AC4.1–AC4.5, AC5.1, AC5.2.

**Tests to add:**
- `AC4.1 lists the promo's candidate declarations`
- `AC4.2 a confirmed culprit is restored and rechecked`, `AC4.2 a culprit whose failure doesn't come back is inconclusive`
- `AC4.3 the demo fixture's culprits`
- `AC4.4 the small-range media query pair`
- `AC4.5 culprits are skipped in Firefox, WebKit and with --no-culprits`
- `AC5.1 one cropped screenshot per confirmed failure`, `AC5.2 outlines are removed after each screenshot`

**Verification (expected output)**
- `pnpm check`: exits 0.
- `node dist/cli.js check fixtures/demo.html`: the culprit `.promo { min-width: 400px }` at `demo.html:13` and `.badge-table { width: 240px }` at `demo.html:18`, and the media query message at 768.

**Planned commits**
1. `feat(culprit): find candidate declarations through CDP`
2. `feat(culprit): prove culprits by switching them off and restoring`
3. `feat(shots): outline failures and save cropped screenshots`
4. `docs: record the demo fixture's full culprit list`

---

## Phase 5 (∥ 4): reports, exit codes and the library API
**Goal:** text, JSON, HTML and Markdown reports, the `--fail-on` policy, secrets redacted, and the library API.

**Cites:** SPEC §3.2 F6, §4.1–§4.6, §4.9, §7.

**Tasks**
- [ ] `src/report/text.ts`, `json.ts`, `html.ts` and `markdown.ts`.
- [ ] `cli`: `--json`, `--write`, `--fail-on`, the exit codes of §4.9, and redaction of cookie and header values in every output and log.
- [ ] `src/index.ts`: `sweepUrl` and `sweepPage` (AC6.7).
- [ ] `test/e2e.test.ts` steps 3 and 5.

**Acceptance criteria:** AC6.1–AC6.7.

**Tests to add:**
- `AC6.1 text report`, `AC6.2 JSON report` (both against golden files)
- `AC6.3 the HTML report makes no external request`: open it in Chromium with request interception and count non-`file:` requests
- `AC6.4 Markdown marker and table`
- `AC6.5 exit codes`, table-driven over `--fail-on` and results
- `AC6.6 no forbidden words in any format`
- `AC6.7 sweepPage never navigates and restores the viewport`
- `cookie and header values are redacted everywhere`

**Verification (expected output)**
- `pnpm check`: exits 0.
- `node dist/cli.js check fixtures/demo.html --write html=/tmp/ls --write markdown=/tmp/ls.md`, then `ls /tmp/ls/shots | wc -l` and `head -1 /tmp/ls.md`: `7` and `<!-- layoutsweep-report -->`.

**Planned commits**
1. `feat(report): render text and JSON reports`
2. `feat(report): render HTML and Markdown reports`
3. `feat(cli): add output options, the fail-on policy and exit codes`
4. `feat: export sweepUrl and sweepPage`

---

## Phase 6: `diff`, `demo` and the README
**Goal:** PR-preview checks that fail only on new failures, a one-command demo, and a README that sells layoutsweep honestly.

**Cites:** SPEC §3.2 F7, F9, §4.1, §4.8, §6.10, §9.3.

**Tasks**
- [ ] `src/diff.ts` and `cli diff` (§6.10).
- [ ] `src/demo.ts` and `cli demo` (§4.8).
- [ ] README: the pitch; a 30-second demo (GIF placeholder until Phase 8); install, including the browser; quick start; CI usage with the workflow of §4.7; the library in a Playwright test; the six failure types, each with a fixture screenshot; what "no layout failure found" means and doesn't; that the 320 px end of the sweep is WCAG 2.2's Reflow width (success criterion 1.4.10); and the privacy note about screenshots of logged-in pages.
- [ ] Human step: write `campaign/pages.txt` with the 50 pages of SPEC §9.3.

**Acceptance criteria:** AC7.1, AC7.2, AC9.1, AC9.2.

**Tests to add:** `AC7.1 new, existing and fixed failures`, `AC7.2 fail-on new`, `AC9.1 the demo matches the expected results`, `AC9.1 a mismatch exits 4`, `AC9.2 the demo takes under 60 seconds`.

**Verification (expected output)**
- `pnpm check`: exits 0.
- `node dist/cli.js demo; echo "exit $?"`: the report, the HTML report's path, and `exit 0`.
- Serve the fixture and a copy without F1 on two ports with `python3 -m http.server`, then `node dist/cli.js diff --base http://127.0.0.1:8001 --head http://127.0.0.1:8002 --path /demo.html`: the other six failures are `existing`, F1 is `fixed`, there's no `new` failure, and the exit code is 0.

**Planned commits**
1. `feat(diff): compare base and head failures`
2. `feat(demo): sweep the bundled fixture and check the results`
3. `docs: write the README`

---

## Phase 7: the GitHub Action and the release workflow
**Goal:** a PR in another repo gets a layoutsweep comment and a failing job when it introduces a layout failure, and the release pipeline is ready for v1.0.0.

**Cites:** SPEC §3.2 F10, §4.7, §8.8, §12.5.

**Tasks**
- [ ] `action.yml` (composite) with its logic in `action/run.sh` and `action/comment.sh`, so tests can run them directly.
- [ ] `.github/workflows/action-test.yml`: on pull requests, serve `fixtures/` on a local port, run `uses: ./` on the demo page with `continue-on-error: true`, then assert that the step failed and `verdict` is `failures`.
- [ ] `.github/workflows/release.yml` as SPEC §8.8.
- [ ] Human step: create `nahoomg/layoutsweep-playground` (ask first) and run the manual check of SPEC §12.5. Record the result, with links, in PROGRESS.

**Acceptance criteria:** AC10.1–AC10.3 by tests; AC10.4 by hand.

**Tests to add:** `AC10.2 updates the existing comment` and `AC10.2 a read-only token warns`, with a fake `gh` on PATH that records its calls; `AC10.3 pull_request_target is refused`; the `action-test.yml` job for AC10.1.

**Verification (expected output)**
- `pnpm check`: exits 0.
- The `action-test` job is green on the PR, and its log shows `verdict=failures`.
- The playground PR shows a failing job, the report in its summary, the artifact, and one updated comment (links in PROGRESS).

**Planned commits**
1. `feat(action): add composite action with summary, artifact and verdict`
2. `feat(action): add sticky PR comment and pull_request_target guard`
3. `ci: test the action against the demo fixture`
4. `build: add the release workflow with npm staged publishing`

---

## Phase 8: the campaign, v1.0.0 and the demo video
**Goal:** evidence from 50 real pages that passes the gate, fixes sent upstream, and a published v1.0.0.

**Cites:** SPEC §9.3, §10.

**Tasks**
- [ ] Run the campaign of SPEC §9.3 and write `docs/CAMPAIGN.md`.
- [ ] Fix every artifact the campaign finds, each with a test. If a fix changes ADR 0001's rules, update the ADR.
- [ ] Human step: file issues or PRs upstream for real failures on open-source sites, and list the links in `docs/CAMPAIGN.md`.
- [ ] Set `package.json`'s version to `1.0.0`, and write the CHANGELOG 1.0.0 section and the README results section.
- [ ] Human step: add the trusted publisher on npmjs.com as SPEC §10 describes, then within 48 hours run `git tag -a v1.0.0 -m "layoutsweep 1.0.0" && git push origin v1.0.0`. Approve the staged version on npmjs.com with 2FA, publish the draft GitHub release, then move `v1`: `git tag -f v1 v1.0.0 && git push -f origin v1`. The human runs these; they're denied to Claude.
- [ ] Human step: record the demo video: `npx layoutsweep demo`, then the HTML report, then one real campaign failure with its culprit.

**Acceptance criteria:** the §9.3 gate passes; `npm view layoutsweep version` prints `1.0.0`, with provenance shown on npmjs.com; `npx layoutsweep@1.0.0 demo` works on a clean machine after `npx playwright install chromium`.

**Verification (expected output)**
- `docs/CAMPAIGN.md`: 50 pages, at least 90% of the labelled failures real, 10 culprits checked by hand, median under 60 seconds per page.
- `npm view layoutsweep version`: `1.0.0`.

**Planned commits**
1. `docs: add campaign results`
2. `fix: …` (one per artifact found, if any)
3. `chore: release 1.0.0`
