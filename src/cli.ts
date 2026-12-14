#!/usr/bin/env node
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { toUrl } from './browser.js';
import { LayoutsweepError, UsageError } from './errors.js';
import { toReport } from './report/json.js';
import { renderText } from './report/text.js';
import { DEFAULTS, type RunOptions, runSweep } from './sweep.js';
import type { BrowserName } from './types.js';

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

/** A parsed `check` command. */
interface CheckCommand {
  urls: string[];
  run: RunOptions;
  failOn: 'failure' | 'never';
  color: boolean;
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
  if (v.json === true || v.write !== undefined) {
    throw new UsageError('--json and --write are not available yet');
  }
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
  if (v.verbose === true) run.log = (line) => io.err(`${line}\n`);
  const color = io.isTTY && v['no-color'] !== true && io.env.NO_COLOR === undefined;
  return { urls, run, failOn, color };
}

/** `layoutsweep check`: sweeps every URL and prints the text report (SPEC §4.1, §4.9). */
async function runCheck(args: readonly string[], io: Io): Promise<number> {
  const command = parseCheck(args, io);
  const result = await runSweep(command.urls, command.run);
  const report = toReport(result, command.run, ownVersion);
  io.out(renderText(report, { color: command.color }));
  const errors = report.pages.filter((p) => p.error !== null);
  for (const page of errors) io.err(`layoutsweep: ${page.error}\n`);
  if (errors.length > 0) return 3;
  if (command.failOn === 'failure' && report.pages.some((p) => p.failures.length > 0)) return 1;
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
