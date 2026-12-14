#!/usr/bin/env node
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { toUrl } from './browser.js';
import { DEMO_FIXTURE, demoDifferences } from './demo.js';
import { diffPages, joinPath } from './diff.js';
import { EnvironmentError, LayoutsweepError, UsageError } from './errors.js';
import { renderHtml } from './report/html.js';
import { renderJson, toReport } from './report/json.js';
import { renderMarkdown } from './report/markdown.js';
import { REDACTED, redactPages, scrubber, secretsOf } from './report/redact.js';
import { renderText } from './report/text.js';
import { DEFAULTS, type RunOptions, runSweep, type Shot } from './sweep.js';
import type { BrowserName, Failure, PageResult, Report } from './types.js';

const require = createRequire(import.meta.url);
const ownVersion = (require('../package.json') as { version: string }).version;
const playwrightVersion = (require('playwright/package.json') as { version: string }).version;

/** Where the CLI writes. Tests pass their own; `src/cli.ts` is the only module that writes. */
export interface Io {
  out: (text: string) => void;
  err: (text: string) => void;
  /** True when stdout is a terminal. */
  isTTY: boolean;
  env: Record<string, string | undefined>;
}

const processIo: Io = {
  out: (text) => {
    process.stdout.write(text);
  },
  err: (text) => {
    process.stderr.write(text);
  },
  isTTY: Boolean(process.stdout.isTTY),
  env: process.env,
};

export const USAGE = `Usage:
  layoutsweep check URL... [--urls-file FILE] [--min 320] [--max 1440] [--step 16] [--height 900]
                    [--browser chromium|firefox|webkit] [--channel NAME]
                    [--wait load|networkidle|SELECTOR] [--settle MS] [--timeout SECONDS]
                    [--cookie NAME=VALUE ...] [--header "NAME: VALUE" ...] [--ignore SELECTOR ...]
                    [--no-culprits] [--concurrency N] [--fail-on failure|never]
                    [--json] [--write json=PATH] [--write html=DIR] [--write markdown=PATH]
                    [--no-color] [-v]
  layoutsweep diff  --base URL --head URL [--path PATH ...] [the options of check]
                    [--fail-on new|failure|never]
  layoutsweep demo  [--json]
  layoutsweep version
`;

/** Runs one command and returns its exit code (SPEC §4.9). */
export async function main(argv: readonly string[], io: Io = processIo): Promise<number> {
  const [command, ...rest] = argv;
  try {
    switch (command) {
      case 'check':
      case 'diff':
        return await runCommand(command, rest, io);
      case 'demo':
        return await runDemo(rest, io);
      case 'version':
        return runVersion(rest, io);
      case 'help':
      case '--help':
      case '-h':
        io.out(USAGE);
        return 0;
      case undefined:
        throw new UsageError('missing command');
      default:
        throw new UsageError(`unknown command: ${command}`);
    }
  } catch (error) {
    return reportError(error, io);
  }
}

/** The options of `check`, which `diff` shares (SPEC §4.1). */
const RUN_OPTIONS = {
  'urls-file': { type: 'string' },
  min: { type: 'string' },
  max: { type: 'string' },
  step: { type: 'string' },
  height: { type: 'string' },
  browser: { type: 'string' },
  channel: { type: 'string' },
  wait: { type: 'string' },
  settle: { type: 'string' },
  timeout: { type: 'string' },
  cookie: { type: 'string', multiple: true },
  header: { type: 'string', multiple: true },
  ignore: { type: 'string', multiple: true },
  'no-culprits': { type: 'boolean' },
  concurrency: { type: 'string' },
  'fail-on': { type: 'string' },
  json: { type: 'boolean' },
  write: { type: 'string', multiple: true },
  'no-color': { type: 'boolean' },
  verbose: { type: 'boolean', short: 'v' },
} as const;

/** The options of `diff`: those of `check`, the two sites and the paths (SPEC §4.1). */
const DIFF_OPTIONS = {
  ...RUN_OPTIONS,
  base: { type: 'string' },
  head: { type: 'string' },
  path: { type: 'string', multiple: true },
} as const;

/** The policy that decides exit code 1 (SPEC §4.9). `new` is for `diff` only. */
export type FailOn = 'failure' | 'new' | 'never';

/** A `--write` output (SPEC §4.1). */
interface Output {
  kind: 'json' | 'html' | 'markdown';
  path: string;
}

/** A parsed `check` or `diff` command. */
interface RunCommand {
  mode: 'check' | 'diff';
  /** The URLs to sweep. For `diff`: each path on the base site, then each on the head site. */
  urls: string[];
  /** The paths of a `diff`, or none for `check`. */
  paths: string[];
  run: RunOptions;
  failOn: FailOn;
  /** Print the JSON report instead of the text report. */
  json: boolean;
  outputs: Output[];
  color: boolean;
  verbose: boolean;
}

/** A whole number option, at least `least`. */
function whole(name: string, value: string | undefined, fallback: number, least: number): number {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value)) throw new UsageError(`--${name} must be a whole number, not ${value}`);
  const n = Number(value);
  if (n < least) throw new UsageError(`--${name} must be at least ${least}`);
  return n;
}

/** `--cookie NAME=VALUE`. Values never appear in messages (SPEC §7). */
function cookies(values: readonly string[] | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const value of values ?? []) {
    const at = value.indexOf('=');
    const name = at > 0 ? value.slice(0, at).trim() : '';
    if (name === '') throw new UsageError('--cookie needs NAME=VALUE');
    out[name] = value.slice(at + 1);
  }
  return out;
}

/** `--header "NAME: VALUE"`. Values never appear in messages (SPEC §7). */
function headers(values: readonly string[] | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const value of values ?? []) {
    const at = value.indexOf(':');
    const name = at > 0 ? value.slice(0, at).trim() : '';
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)) {
      throw new UsageError('--header needs "NAME: VALUE"');
    }
    out[name] = value.slice(at + 1).trim();
  }
  return out;
}

/** `--write json=PATH`, `--write html=DIR` and `--write markdown=PATH`, in the order given. */
function outputs(values: readonly string[] | undefined): Output[] {
  return (values ?? []).map((value) => {
    const at = value.indexOf('=');
    const kind = at < 0 ? '' : value.slice(0, at);
    const path = value.slice(at + 1);
    if ((kind !== 'json' && kind !== 'html' && kind !== 'markdown') || path === '') {
      throw new UsageError(`--write needs json=PATH, html=DIR or markdown=PATH, not ${value}`);
    }
    return { kind, path };
  });
}

/** The URLs of `--urls-file`: one per line, without blank lines and `#` comments. */
function urlsFile(path: string | undefined): string[] {
  if (path === undefined) return [];
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    throw new UsageError(`--urls-file: can't read ${path}`);
  }
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
}

/** A `--path` of `diff`, starting with `/`. */
function diffPath(value: string): string {
  const path = value.trim();
  if (path === '') throw new UsageError('--path needs a path, such as /pricing');
  return path.startsWith('/') ? path : `/${path}`;
}

/** The URLs of a command: the targets of `check`, or each path on both sites for `diff`. */
function targets(
  mode: 'check' | 'diff',
  parsed: { values: ParsedValues; positionals: string[] },
): { urls: string[]; paths: string[] } {
  const v = parsed.values;
  if (mode === 'check') {
    for (const name of ['base', 'head', 'path'] as const) {
      if (v[name] !== undefined) throw new UsageError(`--${name} works only with diff`);
    }
    const urls = [...parsed.positionals, ...urlsFile(v['urls-file'])].map(toUrl);
    if (urls.length === 0) throw new UsageError('check needs at least one URL');
    return { urls, paths: [] };
  }
  if (parsed.positionals.length > 0 || v['urls-file'] !== undefined) {
    throw new UsageError('diff sweeps --path on --base and --head, and takes no other URLs');
  }
  if (v.base === undefined || v.head === undefined) {
    throw new UsageError('diff needs --base URL and --head URL');
  }
  const base = toUrl(v.base);
  const head = toUrl(v.head);
  const paths = (v.path ?? ['/']).map(diffPath);
  return {
    urls: [...paths.map((p) => joinPath(base, p)), ...paths.map((p) => joinPath(head, p))],
    paths,
  };
}

/** The option values `parseArgs` returns for `check` and `diff`. */
type ParsedValues = ReturnType<
  typeof parseArgs<{ options: typeof DIFF_OPTIONS; allowPositionals: true }>
>['values'];

/** Colour only for a terminal, never with `--no-color` or a non-empty `NO_COLOR` (SPEC §4.1). */
function colorFor(io: Io, noColor: boolean): boolean {
  return io.isTTY && !noColor && (io.env.NO_COLOR ?? '') === '';
}

function parseRun(mode: 'check' | 'diff', args: readonly string[], io: Io): RunCommand {
  let parsed: { values: ParsedValues; positionals: string[] };
  try {
    parsed = parseArgs({ args: [...args], options: DIFF_OPTIONS, allowPositionals: true });
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
  const v = parsed.values;
  const browser = v.browser ?? 'chromium';
  if (browser !== 'chromium' && browser !== 'firefox' && browser !== 'webkit') {
    throw new UsageError(`--browser must be chromium, firefox or webkit, not ${browser}`);
  }
  const failOn = v['fail-on'] ?? (mode === 'diff' ? 'new' : 'failure');
  if (failOn !== 'failure' && failOn !== 'never' && (failOn !== 'new' || mode !== 'diff')) {
    const allowed = mode === 'diff' ? 'new, failure or never' : 'failure or never';
    throw new UsageError(`--fail-on must be ${allowed} for ${mode}, not ${failOn}`);
  }
  const min = whole('min', v.min, DEFAULTS.min, 1);
  const max = whole('max', v.max, DEFAULTS.max, 1);
  if (min > max) throw new UsageError(`--min (${min}) must not be more than --max (${max})`);
  const { urls, paths } = targets(mode, parsed);
  const run: RunOptions = {
    min,
    max,
    step: whole('step', v.step, DEFAULTS.step, 1),
    height: whole('height', v.height, DEFAULTS.height, 1),
    ignore: v.ignore ?? [],
    culprits: v['no-culprits'] !== true,
    browser: browser as BrowserName,
    load: {
      wait: v.wait ?? DEFAULTS.wait,
      settle: whole('settle', v.settle, DEFAULTS.settle, 0),
      timeout: whole('timeout', v.timeout, DEFAULTS.timeout, 1),
    },
    cookies: cookies(v.cookie),
    headers: headers(v.header),
    concurrency: whole('concurrency', v.concurrency, DEFAULTS.concurrency, 1),
  };
  if (v.channel !== undefined) run.channel = v.channel;
  const written = outputs(v.write);
  // The HTML report shows each confirmed failure's screenshot.
  if (written.some((o) => o.kind === 'html')) run.screenshots = true;
  return {
    mode,
    urls,
    paths,
    run,
    failOn,
    json: v.json === true,
    outputs: written,
    color: colorFor(io, v['no-color'] === true),
    verbose: v.verbose === true,
  };
}

/**
 * The exit code of a run that completed (SPEC §4.9): 3 when a page couldn't be swept, 1 when a
 * page fails the `--fail-on` policy, and otherwise 0. `failure` counts every confirmed failure
 * on the page, and `new` only those that `diff` found new (AC7.2). A `diff` page's fixed
 * failures come from the base site and never count.
 */
export function exitCode(pages: readonly PageResult[], failOn: FailOn): number {
  if (pages.some((p) => p.error !== null)) return 3;
  const fails = (f: Failure): boolean =>
    f.confirmed && (failOn === 'new' ? f.status === 'new' : f.status !== 'fixed');
  if (failOn !== 'never' && pages.some((p) => p.failures.some(fails))) return 1;
  return 0;
}

/** Names the cookies and headers a run sends, with their values redacted (SPEC §7). */
function sentLines(cookies: Record<string, string>, headers: Record<string, string>): string[] {
  const lines: string[] = [];
  const names = Object.keys(cookies);
  if (names.length > 0) lines.push(`cookies: ${names.map((n) => `${n}=${REDACTED}`).join('; ')}`);
  const fields = Object.keys(headers);
  if (fields.length > 0)
    lines.push(`headers: ${fields.map((n) => `${n}: ${REDACTED}`).join('; ')}`);
  return lines;
}

/**
 * The environment variable that names the workflow artifact holding the HTML report. The Action
 * sets it, so the PR comment can say where the screenshots are.
 */
export const ARTIFACT_VARIABLE = 'LAYOUTSWEEP_ARTIFACT';

/** Writes a file, creating its directory. A failure is an environment error (exit 3). */
function writeOutput(path: string, data: string | Buffer): void {
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new EnvironmentError(`couldn't write ${path}: ${reason}`, { cause: error });
  }
}

/** Writes the HTML report, `DIR/index.html`, and its screenshots in `DIR/shots/` (SPEC §4.6). */
function writeHtml(
  dir: string,
  report: Report,
  shots: readonly Shot[],
  scrub: (text: string) => string,
): void {
  writeOutput(join(dir, 'index.html'), scrub(renderHtml(report)));
  for (const shot of shots) writeOutput(join(dir, shot.path), shot.png);
}

/** Writes every `--write` output, with every secret scrubbed from its text. */
function writeOutputs(
  command: RunCommand,
  report: Report,
  shots: readonly Shot[],
  io: Io,
  scrub: (text: string) => string,
): void {
  const artifact = io.env[ARTIFACT_VARIABLE] ?? '';
  let screenshots: string | null = null;
  if (command.outputs.some((o) => o.kind === 'html')) {
    screenshots =
      artifact === ''
        ? 'Screenshots are in the HTML report.'
        : `Screenshots are in this run's \`${artifact}\` artifact.`;
  }
  for (const output of command.outputs) {
    if (output.kind === 'json') {
      writeOutput(output.path, scrub(renderJson(report)));
    } else if (output.kind === 'markdown') {
      writeOutput(output.path, scrub(renderMarkdown(report, { screenshots })));
    } else {
      writeHtml(output.path, report, shots, scrub);
    }
  }
}

/**
 * `layoutsweep check` and `layoutsweep diff`: sweeps the pages, prints the text or JSON report,
 * writes the `--write` outputs, and returns the exit code (SPEC §4.1, §4.9, §6.10). Everything
 * it prints or writes after parsing has the cookie and header values scrubbed (SPEC §7).
 */
async function runCommand(
  mode: 'check' | 'diff',
  args: readonly string[],
  io: Io,
): Promise<number> {
  const command = parseRun(mode, args, io);
  const { cookies, headers } = command.run;
  const scrub = scrubber(secretsOf(cookies, headers));
  const safe: Io = {
    ...io,
    out: (text) => io.out(scrub(text)),
    err: (text) => io.err(scrub(text)),
  };
  try {
    if (command.verbose) {
      const log = (line: string): void => safe.err(`${line}\n`);
      command.run.log = log;
      for (const line of sentLines(cookies, headers)) log(line);
    }
    const arrange =
      mode === 'diff' ? (pages: PageResult[]) => diffPages(command.paths, pages) : undefined;
    const result = await runSweep(command.urls, command.run, arrange);
    const pages = redactPages(result.pages, scrub);
    const report = toReport({ ...result, pages }, command.run, ownVersion, mode);
    safe.out(command.json ? renderJson(report) : renderText(report, { color: command.color }));
    writeOutputs(command, report, result.shots, io, scrub);
    for (const page of report.pages) {
      if (page.error !== null) safe.err(`layoutsweep: ${page.error}\n`);
    }
    return exitCode(report.pages, command.failOn);
  } catch (error) {
    return reportError(error, safe);
  }
}

/**
 * `layoutsweep demo [--json]` (SPEC §4.8, AC9.1): sweeps the bundled fixture in Chromium with the
 * default options, prints the report, writes the HTML report to a new temporary directory, and
 * compares the results with SPEC §12.2. `fixture` replaces the bundled fixture, for tests.
 */
export async function runDemo(
  args: readonly string[],
  io: Io,
  fixture: string = DEMO_FIXTURE,
): Promise<number> {
  try {
    return await demo(args, io, fixture);
  } catch (error) {
    return reportError(error, io);
  }
}

/** A new temporary directory for the demo's HTML report. */
function demoDirectory(): string {
  try {
    return mkdtempSync(join(tmpdir(), 'layoutsweep-demo-'));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new EnvironmentError(`couldn't create a temporary directory: ${reason}`, {
      cause: error,
    });
  }
}

async function demo(args: readonly string[], io: Io, fixture: string): Promise<number> {
  let json: boolean;
  try {
    const { values } = parseArgs({ args: [...args], options: { json: { type: 'boolean' } } });
    json = values.json === true;
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
  const run: RunOptions = {
    min: DEFAULTS.min,
    max: DEFAULTS.max,
    step: DEFAULTS.step,
    height: DEFAULTS.height,
    ignore: [],
    culprits: true,
    browser: 'chromium',
    load: { wait: DEFAULTS.wait, settle: DEFAULTS.settle, timeout: DEFAULTS.timeout },
    cookies: {},
    headers: {},
    concurrency: 1,
    screenshots: true,
  };
  const result = await runSweep([toUrl(fixture)], run);
  const report = toReport(result, run, ownVersion);
  const dir = demoDirectory();
  writeHtml(dir, report, result.shots, (text) => text);
  io.out(json ? renderJson(report) : renderText(report, { color: colorFor(io, false) }));
  // With --json, stdout carries the JSON alone.
  const where = `HTML report: ${join(dir, 'index.html')}\n`;
  if (json) io.err(where);
  else io.out(where);
  const [page] = report.pages;
  const differences = page === undefined ? ['no page was swept'] : demoDifferences(page);
  if (differences.length > 0) {
    io.err("layoutsweep: the demo didn't reproduce; please open an issue\n");
    for (const difference of differences) io.err(`  ${difference}\n`);
    return 4;
  }
  return 0;
}

function runVersion(args: readonly string[], io: Io): number {
  if (args.length > 0) throw new UsageError(`version takes no arguments: ${args.join(' ')}`);
  io.out(`layoutsweep ${ownVersion} (playwright ${playwrightVersion})\n`);
  return 0;
}

function reportError(error: unknown, io: Io): number {
  if (error instanceof UsageError) {
    io.err(`layoutsweep: ${error.message}\n\n${USAGE}`);
    return error.exitCode;
  }
  if (error instanceof LayoutsweepError) {
    io.err(`layoutsweep: ${error.message}\n`);
    return error.exitCode;
  }
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  io.err(`layoutsweep: internal error: ${message}\n`);
  return 4;
}

function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return realpathSync(entry) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  void main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      process.exitCode = reportError(error, processIo);
    },
  );
}
