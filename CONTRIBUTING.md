# Contributing

Thanks for helping. layoutsweep is small on purpose: one runtime dependency (`playwright`), a
spec in `docs/SPEC.md`, and a test for every acceptance criterion.

## Set up

```bash
pnpm install
pnpm exec playwright install --with-deps chromium firefox webkit
```

You need Node 22 or later and pnpm 11.

## Before you open a pull request

- Run `pnpm check`. It runs Biome, the type check, the build and every test.
- Add a test for what you change. Tests never use the network: pages come from `file://` paths
  or a `node:http` server on 127.0.0.1 that the test starts.
- Use [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`,
  `test:`), one logical change per commit.
- If you change behaviour the spec describes, update `docs/SPEC.md` in the same pull request.

## Reporting a false failure

If layoutsweep reports a failure a visitor wouldn't see, open an issue with the URL (or a small
page that reproduces it), the command you ran, and the JSON report (`--json`). These reports
shape the detection rules in `docs/adr/0001-the-page-is-its-own-reference.md`.
