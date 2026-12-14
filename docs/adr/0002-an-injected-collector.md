# 0002: Collect geometry with an injected script; use CDP only for culprits

- **Status:** accepted
- **Date:** 2026-12-14

## Context
CDP's `DOMSnapshot.captureSnapshot` returns boxes and styles for a whole page in one call, but only in Chromium. Layout bugs are often engine-specific, and Safari users meet WebKit's. Clipped text also needs the rectangles of text ranges, which a DOM snapshot doesn't give directly.

## Decision
One self-contained collector function runs through `page.evaluate` in all three engines and reads boxes, computed styles and text ranges itself (SPEC §6.4). CDP is used only where nothing else works: culprits, and media queries in cross-origin stylesheets, both in Chromium.

## Consequences
- Easier: the same detection in Chromium, Firefox and WebKit, and full control over what's measured.
- Harder: on very large pages, calling `getComputedStyle` per element is slower than a CDP snapshot, so the collector stops at 20,000 elements. The collector can't share code with Node modules.
- Revisit if the Phase 8 median sweep time passes 60 seconds per page.
