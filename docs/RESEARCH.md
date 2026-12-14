# Research notes (checked Dec 14, 2026)

## Is the problem real?
- **ReDeCheck** (Walsh, Kapfhammer and McMinn, ISSTA 2017) describes responsive layout failures that "often occur intermittently at unpredictable and occasionally small ranges of viewport widths", and notes the lack of tools to detect them. https://eprints.whiterose.ac.uk/116991/1/c49.pdf
- The same authors' oracle-free paper (2017) argues that checking responsive layouts is largely manual in practice, which leaves failures on many live sites, and checks a page's consistency across widths instead. https://eprints.whiterose.ac.uk/116989/10/c50-3.pdf
- The research is still active: a 2026 arXiv paper studies these failures together with localization, and notes they often go unnoticed until a page is live because they occupy a narrow range of widths. https://arxiv.org/pdf/2605.25476

## Existing tools and research
- **ReDeCheck** is a Java research tool on GitHub with a regression mode and a common-failure mode, covering five failure types: element collision, element protrusion, viewport protrusion, small-range layouts and wrapping. https://eprints.whiterose.ac.uk/116991/
- **VISER and VERVE** (STVR 2021) classify ReDeCheck's reports automatically, by manipulating the opacity of the elements involved and comparing screenshots. https://eprints.whiterose.ac.uk/165542/8/stvr.1756.pdf
- **Layout DR** re-implemented ReDeCheck, and Althomali's 2022 thesis adds classification and automated repair; developers still had to investigate the reports by hand. https://etheses.whiterose.ac.uk/id/eprint/31157/1/althomali-thesis.pdf
- **Multi-viewport browsers** (Responsively App, Polypane) let a person look at many widths at once. **Screenshot comparison** (Percy, Chromatic, BackstopJS, Vitest's `toMatchScreenshot`) compares against a baseline at chosen widths. Neither hunts failures on its own. [Likely]
- **Accessibility scanners** such as axe-core check markup and contrast, not geometry across widths. [Likely] WCAG 2.2's Reflow criterion (1.4.10) asks for no two-dimensional scrolling at 320 CSS px, which is the low end of layoutsweep's default sweep.

## Why build it anyway
- I found no maintained tool that finds these failures automatically, with exact ranges, confirmed culprits and screenshots, in CI. [Likely] On Dec 14, 2026, `layoutsweep`, `everywidth` and `reflowcheck` were all free on npm.
- The hard part is engineering: geometry collection across three engines, detection without an oracle, bisection to the exact pixel, and culprits proven through CDP.
- It extends the portfolio's thread: proof (a width that reproduces, and a culprit that switching off removes), not a guess.

## Risks
- Real pages are messier than the fixture: carousels, sticky headers, intentional overlaps. The campaign gate and `--ignore` exist for this.
- Very large pages can be slow (ADR 0002).
- Engines can disagree by a pixel or two; AC8.2 records any difference instead of hiding it.
- Someone could productize the same research, or "AI visual QA" tools could claim the space. Precision and proof are the defence.

## Stack sources
- Node.js release schedule (Node 26 is the last line under the old model and entered LTS on Oct 28, 2026): https://nodejs.org/en/blog/announcements/evolving-the-nodejs-release-schedule and https://www.devx.com/coding/nodejs-26-lts-new-features-release-date/
- TypeScript 7.0 (Jul 8, 2026): https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/
- Playwright 1.66: https://newreleases.io/project/npm/playwright/release/1.66.0
- Vitest 5.0 (Sep 3, 2026): https://main.vitest.dev/blog
- Biome releases (2.5.x): https://github.com/biomejs/biome/releases
- pnpm 11 (needs Node 22 or later): https://pnpm.io/blog/releases/11.0
- npm trusted publishing: https://docs.npmjs.com/trusted-publishers
- Staged publishing can create new packages (Oct 2, 2026): https://github.blog/changelog/2026-10-02-npm-staged-publishing-now-supports-creating-new-packages
- Unvalidated trusted-publisher configurations expire after 48 hours (Oct 2, 2026): https://github.blog/changelog/2026-10-02-unvalidated-npm-trusted-publishing-configurations-now-expire
