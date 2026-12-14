import type { Failure, PageResult, Range, Report } from '../types.js';
import { declaration, formatRanges, label, noFailure, pageName, SCOPE, summary } from './common.js';

/** Escapes text for HTML content and attribute values. */
function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Escaped text whose `backticked` parts become code, as in a small-range note. */
function withCode(text: string): string {
  return esc(text).replace(/`([^`]+)`/g, '<code>$1</code>');
}

/** A percentage with at most two decimals. */
function percent(n: number): string {
  return `${Number(n.toFixed(2))}%`;
}

/**
 * The bar from `min` to `max` with each range shaded and labelled (SPEC §4.6). A label starts at
 * its range, or ends at it when the range starts in the bar's right half.
 */
function bar(ranges: readonly Range[], min: number, max: number): string {
  const span = max - min + 1;
  const marks = ranges.map(([a, b]) => {
    const left = (a - min) / span;
    const style = `left: ${percent(left * 100)}; width: ${percent(((b - a + 1) / span) * 100)}`;
    const side = left > 0.5 ? ' class="end"' : '';
    return `<span style="${style}"${side}><b>${formatRanges([[a, b]])}</b></span>`;
  });
  return (
    `<div class="bar" title="${formatRanges(ranges)} px, of ${min}–${max} px">${marks.join('')}</div>\n` +
    `<div class="scale"><span>${min} px</span><span>${max} px</span></div>`
  );
}

function culpritTable(failure: Failure): string {
  if (failure.culprits.length === 0) return '';
  const rows = failure.culprits.map(
    (c) =>
      `<tr><td><code>${esc(declaration(c))}</code></td><td>${esc(c.source)}:${c.line}</td>` +
      `<td class="${c.result}">${c.result}</td></tr>`,
  );
  return (
    '<table><thead><tr><th>Culprit</th><th>Source</th><th>Result</th></tr></thead>\n' +
    `<tbody>\n${rows.join('\n')}\n</tbody></table>`
  );
}

function screenshot(failure: Failure): string {
  if (failure.screenshot === null) return '';
  const parent = failure.type === 'element-protrusion' ? ', and its parent in blue' : '';
  const alt = `Screenshot at the failure's middle width, with the failing elements outlined in red${parent}`;
  return `<img src="${esc(failure.screenshot)}" alt="${esc(alt)}">`;
}

function failureCard(failure: Failure, report: Report): string {
  const parts = [
    `<article class="failure${failure.status === null ? '' : ` ${failure.status}`}">`,
    `<h3>${failure.status === null ? '' : `<span class="status">${failure.status}</span> `}` +
      `${esc(label(failure))} <span class="muted">${formatRanges(failure.ranges)}</span></h3>`,
    ...failure.elements.map((sel) => `<p class="element"><code>${esc(sel)}</code></p>`),
    bar(failure.ranges, report.options.min, report.options.max),
    `<p>${esc(failure.detail)}</p>`,
    culpritTable(failure),
    failure.note === null ? '' : `<p class="note">${withCode(failure.note)}</p>`,
    screenshot(failure),
    '</article>',
  ];
  return parts.filter((p) => p !== '').join('\n');
}

function resizeOnlyTable(failures: readonly Failure[]): string {
  const rows = failures.map(
    (f) =>
      `<tr><td>${esc(label(f))}</td><td>${f.elements.map((s) => `<code>${esc(s)}</code>`).join('<br>')}</td>` +
      `<td>${formatRanges(f.ranges)}</td><td>${esc(f.detail)}</td></tr>`,
  );
  return (
    "<h3>Resize-only: these didn't reproduce on a fresh load</h3>\n" +
    '<table><thead><tr><th>Failure</th><th>Element</th><th>Widths</th><th>Detail</th></tr></thead>\n' +
    `<tbody>\n${rows.join('\n')}\n</tbody></table>`
  );
}

function pageSection(page: PageResult, report: Report): string {
  const { min, max } = report.options;
  const parts = [`<section class="page">`, `<h2>${esc(pageName(page))}</h2>`];
  if (page.error !== null) {
    parts.push(`<p class="muted"><code>${esc(page.url)}</code></p>`);
    parts.push(`<p class="error">${esc(page.error)}</p>`);
    return [...parts, '</section>'].join('\n');
  }
  const breakpoints =
    page.breakpoints.length === 0 ? 'no breakpoints' : `breakpoints ${page.breakpoints.join(', ')}`;
  parts.push(
    `<p class="muted"><code>${esc(page.url)}</code> · ${page.widths_checked} widths checked, ` +
      `${min}–${max} px · ${breakpoints}</p>`,
  );
  // In `diff` mode, fixed failures come from the base site: the page itself has none of them.
  if (page.failures.every((f) => f.status === 'fixed')) {
    parts.push(`<p class="ok">${noFailure(page.widths_checked)}</p>`);
  }
  for (const failure of page.failures) parts.push(failureCard(failure, report));
  if (page.resize_only.length > 0) parts.push(resizeOnlyTable(page.resize_only));
  if (page.warnings.length > 0) {
    const items = page.warnings.map((w) => `<li>${esc(w)}</li>`).join('\n');
    parts.push(`<ul class="warnings">\n${items}\n</ul>`);
  }
  return [...parts, '</section>'].join('\n');
}

/** Inline styles: the report loads nothing else (AC6.3). */
const STYLE = `:root { color-scheme: light dark; --fg: #1f2328; --muted: #59636e; --line: #d1d9e0;
  --bg: #fff; --card: #f6f8fa; --bad: #cf222e; --warn: #9a6700; --ok: #1a7f37; }
@media (prefers-color-scheme: dark) { :root { --fg: #f0f6fc; --muted: #9198a1; --line: #3d444d;
  --bg: #0d1117; --card: #151b23; --bad: #ff7b72; --warn: #d29922; --ok: #3fb950; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg);
  font: 15px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
main { max-width: 64rem; margin: 0 auto; padding: 2rem 1rem 4rem; }
h1 { font-size: 1.5rem; margin: 0 0 0.25rem; }
h2 { font-size: 1.25rem; margin: 2.5rem 0 0.25rem; overflow-wrap: anywhere; }
h3 { font-size: 1rem; margin: 0 0 0.5rem; }
p { margin: 0.25rem 0; }
code { font: 0.875em/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  overflow-wrap: anywhere; }
.muted { color: var(--muted); font-weight: normal; }
.failure { background: var(--card); border: 1px solid var(--line); border-radius: 8px;
  padding: 1rem; margin: 1rem 0; }
.bar { position: relative; height: 1rem; margin: 1.75rem 0 0.25rem; background: var(--line);
  border-radius: 4px; }
.bar span { position: absolute; top: 0; bottom: 0; min-width: 3px; background: var(--bad);
  border-radius: 2px; }
.bar b { position: absolute; bottom: 100%; left: 0; padding-bottom: 2px; font-size: 0.75rem;
  white-space: nowrap; color: var(--bad); }
.bar .end b { left: auto; right: 0; }
.scale { display: flex; justify-content: space-between; font-size: 0.75rem; color: var(--muted);
  margin-bottom: 0.75rem; }
table { border-collapse: collapse; margin: 0.75rem 0; font-size: 0.875rem; }
th, td { text-align: left; padding: 0.25rem 1rem 0.25rem 0; border-bottom: 1px solid var(--line);
  vertical-align: top; }
.confirmed { color: var(--bad); font-weight: 600; }
.status { font-size: 0.75rem; font-weight: 600; text-transform: uppercase; padding: 0 0.4em;
  border: 1px solid currentColor; border-radius: 4px; color: var(--bad); }
.existing .status { color: var(--warn); }
.fixed .status { color: var(--ok); }
.fixed .bar span { background: var(--ok); }
.fixed .bar b { color: var(--ok); }
.inconclusive { color: var(--warn); }
.ok { color: var(--ok); }
.error { color: var(--bad); }
.warnings { color: var(--warn); padding-left: 1.25rem; }
img { display: block; max-width: 100%; height: auto; margin-top: 0.75rem;
  border: 1px solid var(--line); }
footer { margin-top: 3rem; font-size: 0.8rem; color: var(--muted); }`;

/**
 * The HTML report (SPEC §4.6): one self-contained page with inline CSS and no scripts, fonts or
 * external images. Screenshots load from `shots/` next to it, so it works when opened from disk.
 */
export function renderHtml(report: Report): string {
  const title = `layoutsweep: ${summary(report)}`;
  const { min, max, step, height } = report.options;
  const meta =
    `${esc(report.browser.name)} ${esc(report.browser.version)} · widths ${min}–${max} px, ` +
    `sampled every ${step} px · viewport height ${height} px · ${report.seconds} s`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
${STYLE}
</style>
</head>
<body>
<main>
<h1>${esc(title)}</h1>
<p class="muted">${meta}</p>
${report.pages.map((page) => pageSection(page, report)).join('\n')}
<footer>layoutsweep ${esc(report.tool.version)} · ${esc(SCOPE)}</footer>
</main>
</body>
</html>
`;
}
