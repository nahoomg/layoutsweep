#!/usr/bin/env node
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { toUrl } from './browser.js';
import { EnvironmentError, LayoutsweepError, UsageError } from './errors.js';
import { renderHtml } from './report/html.js';
import { renderJson, toReport } from './report/json.js';
import { renderMarkdown } from './report/markdown.js';
import { REDACTED, redactPages, scrubber, secretsOf } from './report/redact.js';
import { renderText } from './report/text.js';
import { DEFAULTS, type RunOptions, runSweep, type Shot } from './sweep.js';
import type { BrowserName, PageResult, Report } from './types.js';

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
        return await runCheck(rest, io);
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

/** The policy that decides exit code 1 (SPEC §4.9). */
export type FailOn = 'failure' | 'never';

/** A `--write` output (SPEC §4.1). */
interface Output {
  kind: 'json' | 'html' | 'markdown';
  path: string;
}

/** A parsed `check` command. */
interface CheckCommand {
  urls: string[];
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

function parseCheck(args: readonly string[], io: Io): CheckCommand {
  let parsed: ReturnType<typeof parseArgs<{ options: typeof RUN_OPTIONS; allowPositionals: true }>>;
  try {
    parsed = parseArgs({ args: [...args], options: RUN_OPTIONS, allowPositionals: true });
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
  const v = parsed.values;
  const browser = v.browser ?? 'chromium';
  if (browser !== 'chromium' && browser !== 'firefox' && browser !== 'webkit') {
    throw new UsageError(`--browser must be chromium, firefox or webkit, not ${browser}`);
  }
  const failOn = v['fail-on'] ?? 'failure';
  if (failOn !== 'failure' && failOn !== 'never') {
    throw new UsageError(`--fail-on must be failure or never for check, not ${failOn}`);
  }
  const min = whole('min', v.min, DEFAULTS.min, 1);
  const max = whole('max', v.max, DEFAULTS.max, 1);
  if (min > max) throw new UsageError(`--min (${min}) must not be more than --max (${max})`);
  const urls = [...parsed.positionals, ...urlsFile(v['urls-file'])].map(toUrl);
  if (urls.length === 0) throw new UsageError('check needs at least one URL');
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
  // Colour only for a terminal, and never with --no-color or a non-empty NO_COLOR (SPEC §4.1).
  const color = io.isTTY && v['no-color'] !== true && (io.env.NO_COLOR ?? '') === '';
  return {
    urls,
    run,
    failOn,
    json: v.json === true,
    outputs: written,
    color,
    verbose: v.verbose === true,
  };
}

/**
 * The exit code of a run that completed (SPEC §4.9): 3 when a page couldn't be swept, 1 when a
 * page fails the `--fail-on` policy, and otherwise 0.
 */
export function exitCode(pages: readonly PageResult[], failOn: FailOn): number {
  if (pages.some((p) => p.error !== null)) return 3;
  if (failOn === 'failure' && pages.some((p) => p.failures.some((f) => f.confirmed))) return 1;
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

/** Writes every `--write` output, with every secret scrubbed from its text. */
function writeOutputs(
  command: CheckCommand,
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
      writeOutput(join(output.path, 'index.html'), scrub(renderHtml(report)));
      for (const shot of shots) writeOutput(join(output.path, shot.path), shot.png);
    }
  }
}

/**
 * `layoutsweep check`: sweeps every URL, prints the text or JSON report, writes the `--write`
 * outputs, and returns the exit code (SPEC §4.1, §4.9). Everything it prints or writes after
 * parsing has the cookie and header values scrubbed (SPEC §7).
 */
async function runCheck(args: readonly string[], io: Io): Promise<number> {
  const command = parseCheck(args, io);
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
    const result = await runSweep(command.urls, command.run);
    const pages = redactPages(result.pages, scrub);
    const report = toReport({ ...result, pages }, command.run, ownVersion);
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
