import type { Io } from '../../src/cli.js';

/** An Io that records what the CLI writes, for a terminal when `isTTY` is true. */
export function captureIo(
  env: Record<string, string | undefined> = {},
  isTTY = false,
): Io & {
  stdout: () => string;
  stderr: () => string;
} {
  let out = '';
  let err = '';
  return {
    out: (text) => {
      out += text;
    },
    err: (text) => {
      err += text;
    },
    isTTY,
    env,
    stdout: () => out,
    stderr: () => err,
  };
}
