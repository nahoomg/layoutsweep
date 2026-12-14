import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Report } from '../src/types.js';
import { buildActionToTemp } from './support/build.js';
import { serve, type TestServer } from './support/server.js';

const QUICK = '--min 320 --max 480 --step 16 --settle 0 --no-culprits';

/** A page with the demo's promo, which is too wide from 320 to 399 px, or without it. */
function page(promoTooWide: boolean, more = ''): string {
  return (
    '<!doctype html><html><head><style>body { margin: 0; } ' +
    `.promo { height: 20px;${promoTooWide ? ' min-width: 400px;' : ''} } ` +
    '.wide { width: 450px; height: 20px; }</style></head>' +
    `<body><section><div class="promo"></div></section>${more}</body></html>`
  );
}

/**
 * The environment of a step on a runner: only what the script needs, so a test running in
 * GitHub Actions never writes to the real job's outputs or summary.
 */
function stepEnv(dir: string, more: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {
    PATH: [dirname(process.execPath), process.env.PATH ?? ''].join(delimiter),
    HOME: process.env.HOME ?? dir,
    RUNNER_TEMP: dir,
    GITHUB_OUTPUT: join(dir, 'output'),
    GITHUB_STEP_SUMMARY: join(dir, 'summary.md'),
    ...more,
  };
  const browsers = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (browsers !== undefined) env.PLAYWRIGHT_BROWSERS_PATH = browsers;
  return env;
}

describe('the action', () => {
  let action: { dir: string; remove: () => void };
  let server: TestServer;
  const temps: string[] = [];
  beforeAll(async () => {
    action = buildActionToTemp();
    server = await serve({
      '/site/index.html': page(true),
      '/site/clean.html': page(false),
      // The wide box sticks out unless its chat widget is ignored.
      '/site/chat.html': page(false, '<div class="chat"><div class="wide"></div></div>'),
    });
  });
  afterAll(async () => {
    await server.close();
    action.remove();
    for (const dir of temps) rmSync(dir, { recursive: true, force: true });
  });

  /**
   * Runs `action/run.sh` as a step would, in a new RUNNER_TEMP. It runs asynchronously, because
   * the test server answers the step's requests from this process.
   */
  async function step(command: string, inputs: Record<string, string>) {
    const dir = mkdtempSync(join(tmpdir(), 'layoutsweep-step-'));
    temps.push(dir);
    writeFileSync(join(dir, 'output'), '');
    writeFileSync(join(dir, 'summary.md'), '');
    const child = spawn('bash', [join(action.dir, 'action', 'run.sh'), command], {
      env: stepEnv(dir, inputs),
    });
    let log = '';
    child.stdout.on('data', (chunk: Buffer) => {
      log += chunk.toString();
    });
    child.stderr.on('data', (chunk: Buffer) => {
      log += chunk.toString();
    });
    const status = await new Promise<number | null>((resolve, reject) => {
      child.on('error', reject);
      child.on('close', resolve);
    });
    const read = (name: string) =>
      existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : '';
    return {
      dir,
      status,
      log,
      output: read('output'),
      summary: read('summary.md'),
      json: () => JSON.parse(read('layoutsweep.json')) as Report,
    };
  }

  test('AC10.1 run.sh sweep checks each path, writes the summary and sets the outputs', async () => {
    const run = await step('sweep', {
      INPUT_URL: `${server.origin}/site/`,
      INPUT_PATHS: '/index.html\n\n  clean.html  \n',
      INPUT_ARGS: QUICK,
    });
    expect(run.status, run.log).toBe(0);
    expect(run.output).toBe('verdict=failures\ncode=1\n');
    expect(run.log).toContain('verdict=failures');
    expect(run.json().pages.map((p) => p.url)).toEqual([
      `${server.origin}/site/index.html`,
      `${server.origin}/site/clean.html`,
    ]);
    // The job summary is the Markdown report, which names the artifact.
    expect(run.summary.split('\n')[0]).toBe('<!-- layoutsweep-report -->');
    expect(run.summary).toContain("Screenshots are in this run's `layoutsweep-report` artifact.");
    // The artifact's directory: the HTML report and its screenshot.
    const html = join(run.dir, 'layoutsweep-report');
    expect(existsSync(join(html, 'index.html'))).toBe(true);
    expect(readdirSync(join(html, 'shots'))).toEqual(['01-viewport-protrusion.png']);
  }, 60_000);

  test('AC10.1 run.sh sweep runs diff with base-url, and passes fail-on and quoted args', async () => {
    const diff = await step('sweep', {
      INPUT_URL: `${server.origin}/site`,
      INPUT_BASE_URL: `${server.origin}/site`,
      INPUT_PATHS: 'chat.html',
      // A selector list with a space stays one argument.
      INPUT_ARGS: `--ignore ".chat, .other" ${QUICK}`,
    });
    expect(diff.status, diff.log).toBe(0);
    expect(diff.output).toBe('verdict=no-new-failures\ncode=0\n');
    expect(diff.json().pages.map((p) => [p.path, p.failures.length])).toEqual([['/chat.html', 0]]);

    const never = await step('sweep', {
      INPUT_URL: `${server.origin}/site`,
      INPUT_PATHS: '/index.html',
      INPUT_FAIL_ON: 'never',
      INPUT_ARGS: QUICK,
    });
    expect(never.output).toBe('verdict=failures\ncode=0\n');
  }, 60_000);

  test('AC10.1 run.sh sweep reports invalid inputs with verdict error', async () => {
    const noUrl = await step('sweep', { INPUT_URL: '  ' });
    expect(noUrl.status).toBe(0);
    expect(noUrl.output).toBe('verdict=error\ncode=2\n');
    expect(noUrl.log).toContain('::error title=layoutsweep::the url input is required');
    expect(noUrl.summary).toBe('layoutsweep exited 2 without a report: see the log of its step.\n');

    // An unmatched quote stops the run, and the args never reach the log: they can hold secrets.
    const quote = await step('sweep', {
      INPUT_URL: server.origin,
      INPUT_ARGS: '--cookie session=s3cret "oops',
    });
    expect(quote.output).toBe('verdict=error\ncode=2\n');
    expect(quote.log).toContain('the args input has an unmatched quote');
    expect(quote.log).not.toContain('s3cret');

    const failOn = await step('sweep', { INPUT_URL: server.origin, INPUT_FAIL_ON: 'sometimes' });
    expect(failOn.output).toBe('verdict=error\ncode=2\n');
    expect(failOn.log).toContain('--fail-on must be failure or never for check, not sometimes');
  });

  test('run.sh needs a command', async () => {
    const run = await step('frobnicate', {});
    expect(run.status).toBe(2);
    expect(run.log).toContain('usage: run.sh');
  });
});
