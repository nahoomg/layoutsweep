<!-- layoutsweep-report -->
## layoutsweep: 7 layout failures on 3 pages, 1 resize-only, 1 page not loaded

**`demo.html`** (116 widths checked, 320–1440 px)

| Failure | Element | Widths | Culprit |
|---|---|---|---|
| Clipped (bottom) | `section:nth-of-type(11) > div.teaser` | 320–599 | `.teaser { height: 40px }` (demo.html:56)<br>`.teaser { width: 50% }` (demo.html:56) |
| Clipped (right) | `section:nth-of-type(6) > div.btn` | 320–796 | `.btn { width: 25% }` (demo.html:41)<br>`.btn .label { width: 200px }` (demo.html:42) |
| Overlap | `section.toolbar:nth-of-type(3) > div.logo:nth-of-type(1)`<br>`section.toolbar:nth-of-type(3) > div.search:nth-of-type(2)` | 320–419 | — |
| Sideways scroll | `section:nth-of-type(1) > div.promo` | 320–399 | `.promo { min-width: 400px }` (demo.html:13) |
| Wraps alone | `section:nth-of-type(4) > nav.nav > a:nth-of-type(4)` | 540–719 | — |
| Sticks out of its parent | `… > div.sidebar:nth-of-type(1) > div.badge-table` | 768–956 | `.badge-table { width: 240px }` (demo.html:18) |
| Layout for 1 px | `section.grid:nth-of-type(5)` | 768 | no rule applies at 768: `(max-width: 767px)` ends at 767 and `(min-width: 769px)` starts at 769 |

**`https://shop.example/pricing`** (81 widths checked, 320–1440 px)

no layout failure found at 81 widths

1 resize-only failure, which didn't reproduce on a fresh load, is in the full report.

- warning: the page has more than 20000 elements; only the first 20000 were checked

**`https://shop.example/missing`**: couldn't load https://shop.example/missing: HTTP 404

Screenshots are in this run's `layoutsweep-report` artifact.

<sub>layoutsweep 1.0.0 · Chromium 160 · "No layout failure found" covers the widths checked, not every state of the page.</sub>
