# 0005: Hiding an element doesn't fix its failure

- **Status:** accepted
- **Date:** 2026-12-14

## Context
SPEC §6.8 proves a culprit by switching its declaration off: if the failure disappears, the declaration is `confirmed`. AC2.7 makes an element invisible when its box is 1 px or less on either axis, and invisible elements never take part in a failure.

In Phase 4, switching off `.promo { height: 40px }` on the demo fixture collapsed the empty promo to 0 px tall. That made it invisible, so its `viewport-protrusion` failure disappeared, and `height: 40px` would have been confirmed as the cause of a sideways scroll. The same happens to `.badge-table { height: 30px }` and to the heights of both toolbar boxes, and to any empty box whose size comes from a declaration. A culprit like that sends the reader to the wrong line, which is what ADR 0003 exists to prevent.

## Decision
With the declaration switched off, a failure counts as still present when any of its elements, or the element the declaration was found on, is no longer visible (AC2.7). Such a candidate is `not-the-cause`. The check before switching off, and the check after the restore, are unchanged.

## Consequences
- Easier: a confirmed culprit is a declaration whose removal leaves the elements in place and fixes the layout.
- Harder: when a box has no content, its fixed width can be the real cause but still can't be confirmed, because without the width the box has no area. The demo's toolbar overlap gets no confirmed culprit for that reason. Real elements usually have content, so switching off their width leaves them visible at their content's size.
- Revisit if the campaign's culprit checks (SPEC §9.3) find real causes that this rule hides.
