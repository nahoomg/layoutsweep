#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { LayoutsweepError, UsageError } from './errors.js';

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
