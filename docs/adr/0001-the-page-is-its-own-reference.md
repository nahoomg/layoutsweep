# 0001: The page's own widest layout is the reference

- **Status:** accepted
- **Date:** 2026-12-14

## Context
Nothing says what a page should look like at 517 px. Screenshot comparison needs a baseline and a person to judge every difference, and a design file covers three widths at best. The research behind ReDeCheck showed another way: check that a page's layout stays consistent across widths, so no explicit oracle is needed.

## Decision
For any set of elements, the reference is the widest sampled width where all of them are visible: usually `--max`, or the widest width where a mobile-only element shows. A relation that holds there (inside the parent, no overlap, one row, nothing clipped) and breaks at a narrower width is a failure. Sideways scrolling is a failure at any width. A layout that lasts at most 4 px next to a breakpoint is a failure. Every threshold is 1 CSS pixel.

## Consequences
- Easier: no baseline and no configuration, and a decorative overlap or an intended crop that's present at the widest width is never reported.
- Harder: anything already broken at the widest width is missed, except sideways scrolling. A relation that changes on purpose at narrow widths (a badge that overlaps an icon only on phones) is reported, and users need `--ignore` for it.
- The Phase 8 campaign measures these rules on 50 real pages. An artifact found there changes this ADR, not just the code.
