# 0004: Inline boxes are text, not layout

- **Status:** accepted
- **Date:** 2026-12-14

## Context
`getBoundingClientRect` on an element with `display: inline` returns the union of its line fragments. A link that wraps onto a second line gets a box as wide as the paragraph, so it "overlaps" the links on either line. Inline elements on different lines are lines of reflowed text, and text reflows at every width by design.

In Phase 2, the detectors as SPEC §6.5 first stated them ran on a plain page: one paragraph with four links, one with six `code` tags, a footer of inline links, and a row of inline-block pills, swept from 320 to 1440 in Chromium. They reported 5 `collision` failures between the paragraph's links and 2 `wrapping` failures (the last link and the last tag alone on a line). Every one was ordinary text wrapping. Docs and blog pages are full of such paragraphs, so these false positives alone would sink the campaign's gate of 90% real failures (SPEC §9.3).

## Decision
An element whose computed `display` is `inline` is text. `collision` skips it, and `wrapping` and the small-range scan don't count it among a container's children. Inline-block, flex, grid and block elements are boxes and are checked as before. `viewport-protrusion`, `element-protrusion` and `clipped-content` still include inline elements: text that sticks out of its parent or past the viewport is a real failure.

## Consequences
- Easier: running text never produces overlaps or "wraps alone" failures. The same page gives no failure.
- Harder: a menu made of plain inline links, with no flex or inline-block, that leaves one link alone on a row isn't reported. Neither are inline images that overlap.
- Revisit if the campaign finds real failures among inline elements that this rule hides. Recording whether an inline element spans more than one line (`getClientRects().length`) would let single-line inline boxes back in.
