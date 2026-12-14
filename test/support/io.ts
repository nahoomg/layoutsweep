import type { Io } from '../../src/cli.js';

/** An Io that records what the CLI writes. */
export function captureIo(env: Record<string, string | undefined> = {}): Io & {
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
    isTTY: false,
    env,
    stdout: () => out,
    stderr: () => err,
  };
}
