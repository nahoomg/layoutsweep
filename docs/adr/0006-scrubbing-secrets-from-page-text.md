# 0006: Scrubbing cookie and header values from page text

- **Status:** accepted
- **Date:** 2026-12-14

## Context
SPEC §7 says cookie and header values never appear in a report or log. layoutsweep never prints them itself. But a report is mostly page text: selectors built from IDs and classes, stylesheet URLs as culprit sources, and error messages. A page can put a session token in an element's ID or a stylesheet's query string, and then the token reaches the Markdown report, which the Action posts as a PR comment.

Scrubbing every value from every output covers that. But a value like `1` (`--cookie consent=1`) would then turn every width in a report into `[redacted]`, and `en` would cut class names apart.

## Decision
Before rendering, the CLI replaces every cookie and header value of at least 4 characters with `[redacted]` in every string of the results. It also replaces the credentials of a two-part value such as `Bearer TOKEN`, and the URL-encoded form of each. It scrubs the rendered reports, the `-v` log and error messages the same way. With `-v`, it names the cookies and headers it sends, each with the value `[redacted]`.

Values of 1 to 3 characters aren't scrubbed from page text.

## Consequences
- Easier: a page that echoes a token doesn't leak it through a report, a log or a PR comment.
- Harder: a scrubbed selector no longer matches the page, which is the price of hiding the token. Screenshots can still show what the page displays (SPEC §7.3).
- A 1- to 3-character value that the page echoes can appear in a report. Values that short aren't secrets in practice.
- Revisit if a real site's session values turn out to be shorter, or if the scrubbing shows up in reports of pages that don't echo their cookies.
