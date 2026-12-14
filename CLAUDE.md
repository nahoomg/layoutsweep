# layoutsweep

layoutsweep is a TypeScript CLI, library and GitHub Action. It loads a page in a Playwright browser, resizes it through every width between `--min` and `--max`, collects the geometry of every element at sampled widths, and finds responsive layout failures by comparing each width with the page's widest layout. It finds the exact width range of each failure by bisection, confirms it on a fresh load, names and proves the CSS declaration behind it (Chromium only), and saves a screenshot. npm package `layoutsweep`, ESM only, CLI `layoutsweep`.

Docs, read by path (don't @-import them): spec `docs/SPEC.md`, phases `docs/PLAN.md`, session log `docs/PROGRESS.md`, decisions `docs/adr/`, background `docs/RESEARCH.md`, campaign results `docs/CAMPAIGN.md` (from Phase 8).

## Session protocol (every session)
1. Read `docs/PLAN.md` and `docs/PROGRESS.md` first, then the `docs/SPEC.md` sections the current phase cites.
2. Work only on the next unchecked phase. Never start the phase after it.
3. Before ending: tick finished tasks in `docs/PLAN.md`, append a `docs/PROGRESS.md` entry from its template, and commit both.
4. The `ship-phase` skill (`/ship-phase`) runs the whole loop for one phase.

## Commands
- Set up: `pnpm install`, then once per machine `pnpm exec playwright install --with-deps chromium firefox webkit`.
- Build: `pnpm build` (tsc, into `dist/`). Run: `node dist/cli.js <command>` (SPEC §4.1). `node dist/cli.js demo` shows the magic moment.
- Before every commit: `pnpm check` (Biome, type check, build, every test).
- All tests: `pnpm test`. One test: `pnpm vitest run -t "AC3.2"`.
- Format and fix lint: `pnpm fmt`.

## Architecture boundaries (what may import what)
- `src/cli.ts` is the only module that writes to stdout or stderr, or sets `process.exitCode`. Everything else returns data or throws `LayoutsweepError`.
- `src/browser.ts` is the only module that launches browsers or creates contexts. `src/sweep.ts` drives pages it's given.
- `src/collect.ts` exports one self-contained function. Playwright serializes it into the page, so it can't import anything, call module-level helpers, or close over variables. Its types live in `src/types.ts`.
- `src/detect.ts`, `src/ranges.ts` and `src/breakpoints.ts` (parsing) are pure: data in, data out, no browser. They're tested on recorded snapshots.
- `src/culprit.ts` is the only module that uses CDP, apart from `src/breakpoints.ts` reading cross-origin media queries.
- `src/report/*` turns results into text, JSON, HTML and Markdown. `src/index.ts` is the public library API and re-exports nothing else.

## Rules that differ from defaults
- The only runtime dependency is `playwright`. Dev tools are TypeScript, Biome, Vitest and `@types/node`. Ask the human before adding any dependency.
- layoutsweep changes the page under test in exactly three ways: the stylesheet that turns off animations (injected before page scripts run), the outlines it draws for a screenshot (removed right after), and a culprit check's switched-off declaration (restored right after). Nothing else touches the page.
- A failure is reported only when it reproduces on a fresh load at its middle width. Anything else is `resize-only`, listed separately (AC3.3).
- A culprit is `confirmed` only when switching it off makes its failure disappear, and the original stylesheet text is always restored and re-checked (AC4.2).
- Thresholds are 1 CSS pixel everywhere, measured with `getBoundingClientRect`, never with the integer `scrollWidth` or `clientWidth` of an element (§6.5).
- Report wording: never say "pixel-perfect", "fully responsive", "no layout bugs", "verified" or "guaranteed". A page without findings says "no layout failure found at N widths".
- stdout carries the command's result (text, or JSON with `--json`) and nothing else. Diagnostics go to stderr.
- Errors are typed (`LayoutsweepError` carries an exit code, §4.9). No floating promises, and no `any` outside the collector's DOM casts.

## Testing rules
- Every acceptance criterion in `docs/SPEC.md` has at least one test whose name starts with its number (`test('AC3.2 the demo fixture gives the expected ranges', …)`). Two exceptions: AC10.1 is proved by the `action-test` workflow job, and AC10.4 is checked by hand on the playground repo.
- Browser tests launch one browser per test file (`beforeAll`) and a fresh context per test. Cross-browser tests use `describe.each(['chromium', 'firefox', 'webkit'])`.
- Pure tests use the recorded snapshots in `test/snapshots/`, written by `pnpm record-snapshots` and committed. Re-record them only in their own `test:` commit that says why.
- Tests never use the network. Pages come from `file://` paths or a `node:http` server on 127.0.0.1 started by the test.
- Never weaken, skip or delete a test to make it pass. If a test is wrong, fix it in its own `test:` commit that explains why.

## Git rules
- One branch per phase, `phase-<N>-<slug>`, cut from an up-to-date main: `git switch main && git pull --ff-only`.
- Conventional Commits, one logical change per commit, subject at most 72 characters. Use the planned messages in `docs/PLAN.md`.
- From the first code commit on, every commit passes `pnpm check`.
- Never commit secrets, `.env` files, reports or `.claude/state/`.
- Never force-push and never push to main. The only push to main is Phase 0's initial `git push -u origin main` (the repo already exists).
- One PR per phase, opened with `gh pr create`. The human merges it with a merge commit. Tags, npm publishing and GitHub releases are the human's job.

## Known gotchas
- Flex and grid items default to `min-width: auto`, so they won't shrink below their content. The demo fixture's sidebar needs `min-width: 0` before its child can stick out; planning found that the hard way.
- An element's `scrollWidth` and `clientWidth` are rounded integers. Measuring clipping with them shifted a range boundary by 6 px during planning (793 instead of 796). Measure with `getBoundingClientRect` and the computed border widths.
- Headless Chromium hides scrollbars, so `document.documentElement.clientWidth` equals the viewport width. Headed browsers and other engines may not. Always use `clientWidth` as the viewport width, never the number you asked for.
- The CSSOM throws a SecurityError on cross-origin stylesheets. In Chromium, `src/breakpoints.ts` reads those media queries through CDP `CSS.getMediaQueries`; in Firefox and WebKit they're skipped with a warning, and the regular sampling still covers the page.
- `CSS.setStyleTexts` changes the rule's source range. Read the rule's range again before restoring the original text.
- Enable the CDP DOM and CSS domains before navigating, so the `styleSheetAdded` events with each sheet's URL and start line arrive. The planning prototype enabled them, then reloaded.
- Functions passed to `page.evaluate` are serialized. A helper defined outside the function doesn't exist in the page.
- The demo fixture is data: Biome ignores `fixtures/`, and its line numbers are part of AC4.3.
- The Stop hook blocks the end of a turn while Biome, the type check or the tests fail, and gives up after 3 tries. Only the human may create `.claude/state/allow-red` to pause it.
- Pro plan limits: one phase per session. If usage runs low, stop at a green commit, write PROGRESS with the exact next step, and end the session.
