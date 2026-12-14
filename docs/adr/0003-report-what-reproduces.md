# 0003: Report what reproduces, and prove culprits by switching them off

- **Status:** accepted
- **Date:** 2026-12-14

## Context
Resizing a loaded page isn't the same as loading it at that width. Some layouts are computed by scripts on load, some only on resize, and some content loads late. A tool that reports whatever it sees while resizing will report things no visitor sees. Naming a culprit by a rule of thumb ("the widest fixed width nearby") is often wrong, and a wrong culprit wastes the reader's time.

## Decision
A failure counts as confirmed only when it reproduces on a fresh load at its middle width; the rest are listed as `resize-only`. A culprit counts as confirmed only when switching it off makes the failure disappear, and switching it back on brings the failure back (SPEC §6.7, §6.8).

## Consequences
- Easier: every confirmed failure is real on a first load at that width, and every confirmed culprit is causal at that width.
- Harder: one extra page load per failure range at most, and several CDP round trips per culprit. Culprits exist only in Chromium, and only for the width that was checked.
- Revisit if the campaign shows resize-only failures that users care about, such as phones rotating between portrait and landscape.
