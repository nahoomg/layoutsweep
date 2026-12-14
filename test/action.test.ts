import { spawn } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Report } from '../src/types.js';
import { buildActionToTemp } from './support/build.js';
import { serve, type TestServer } from './support/server.js';

const root = fileURLToPath(new URL('..', import.meta.url));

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
   * Runs `action/run.sh COMMAND`, or another script of `action/` with no command, as a step
   * would, in a new RUNNER_TEMP. It runs asynchronously, because the test server answers the
   * step's requests from this process.
   */
  async function step(command: string, inputs: Record<string, string>, script = 'run.sh') {
    const dir = mkdtempSync(join(tmpdir(), 'layoutsweep-step-'));
    temps.push(dir);
    writeFileSync(join(dir, 'output'), '');
    writeFileSync(join(dir, 'summary.md'), '');
    const args = [join(action.dir, 'action', script)];
    if (command !== '') args.push(command);
    const child = spawn('bash', args, { env: stepEnv(dir, inputs) });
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

  test('AC10.3 pull_request_target is refused', async () => {
    const refused = await step('guard', { GITHUB_EVENT_NAME: 'pull_request_target' });
    expect(refused.status).toBe(2);
    expect(refused.log).toContain(
      "::error title=layoutsweep refuses pull_request_target::pull_request_target gives the job a token that can write to the repository, and a layoutsweep job runs the pull request's code. Run it on pull_request instead.",
    );
    const allowed = await step('guard', { GITHUB_EVENT_NAME: 'pull_request' });
    expect(allowed.status).toBe(0);
    expect(allowed.log).toBe('');
    // The guard is the action's first step: nothing is installed or run before it.
    const steps = readFileSync(join(root, 'action.yml'), 'utf8').split('\n    - ').slice(1);
    expect(steps[0]).toContain('run: bash "$GITHUB_ACTION_PATH/action/run.sh" guard');
  });

  describe('the pull request comment', () => {
    let bin: string;
    beforeAll(() => {
      bin = mkdtempSync(join(tmpdir(), 'layoutsweep-fake-gh-'));
      temps.push(bin);
      // A gh that records each call and copies the comment body it's given.
      copyFileSync(join(root, 'test', 'support', 'fake-gh.sh'), join(bin, 'gh'));
      chmodSync(join(bin, 'gh'), 0o755);
    });

    const REPORT = '<!-- layoutsweep-report -->\n## layoutsweep: 1 new layout failure on 1 page\n';
    const BOT = { type: 'Bot', login: 'github-actions[bot]' };

    /** Runs comment.sh for pull request 7 with these comments on it, through the fake gh. */
    async function comment(pages: unknown[][], more: Record<string, string> = {}) {
      const dir = mkdtempSync(join(tmpdir(), 'layoutsweep-comment-'));
      temps.push(dir);
      const report = join(dir, 'layoutsweep.md');
      writeFileSync(report, REPORT);
      writeFileSync(join(dir, 'comments.json'), JSON.stringify(pages));
      writeFileSync(join(dir, 'calls'), '');
      const run = await step(
        '',
        {
          PATH: [bin, dirname(process.execPath), process.env.PATH ?? ''].join(delimiter),
          GITHUB_EVENT_NAME: 'pull_request',
          GITHUB_REPOSITORY: 'octo/site',
          PR_NUMBER: '7',
          GH_TOKEN: 'a-token',
          REPORT: report,
          FAKE_GH_CALLS: join(dir, 'calls'),
          FAKE_GH_BODY: join(dir, 'body.md'),
          FAKE_GH_COMMENTS: join(dir, 'comments.json'),
          ...more,
        },
        'comment.sh',
      );
      const calls = readFileSync(join(dir, 'calls'), 'utf8')
        .split('\n')
        .filter((l) => l !== '');
      const body = existsSync(join(dir, 'body.md'))
        ? readFileSync(join(dir, 'body.md'), 'utf8')
        : '';
      return { ...run, report, calls, body };
    }

    const LIST = 'api --paginate --slurp repos/octo/site/issues/7/comments?per_page=100';

    test('AC10.2 updates the existing comment', async () => {
      const run = await comment([
        [
          // A person's comment that quotes the marker, and another bot's comment.
          {
            id: 1,
            user: { type: 'User', login: 'octocat' },
            body: '<!-- layoutsweep-report -->\nme',
          },
          { id: 2, user: BOT, body: 'Deploy preview ready' },
        ],
        [
          {
            id: 42,
            user: BOT,
            body: '<!-- layoutsweep-report -->\n## layoutsweep: 2 layout failures',
          },
        ],
      ]);
      expect(run.status, run.log).toBe(0);
      expect(run.calls).toEqual([
        LIST,
        `api -X PATCH repos/octo/site/issues/comments/42 -F body=@${run.report}`,
      ]);
      expect(run.body).toBe(REPORT);
      expect(run.log).toContain('Updated the layoutsweep comment 42.');
    });

    test('AC10.2 creates the comment when there is none', async () => {
      const run = await comment([[{ id: 2, user: BOT, body: 'Deploy preview ready' }], []]);
      expect(run.status, run.log).toBe(0);
      expect(run.calls).toEqual([
        LIST,
        `api -X POST repos/octo/site/issues/7/comments -F body=@${run.report}`,
      ]);
      expect(run.body).toBe(REPORT);
    });

    test('AC10.2 a read-only token warns', async () => {
      const forbidden = 'Resource not accessible by integration (HTTP 403)';
      const write = await comment([[{ id: 42, user: BOT, body: REPORT }]], {
        FAKE_GH_WRITE_ERROR: forbidden,
      });
      expect(write.status).toBe(0);
      expect(write.calls).toHaveLength(2);
      expect(write.log).toContain(
        "::warning title=layoutsweep::couldn't comment: the token is read-only. Pull requests from forks get a read-only token",
      );
      // A token that can't even list the comments.
      const read = await comment([[]], { FAKE_GH_READ_ERROR: forbidden });
      expect(read.status).toBe(0);
      expect(read.calls).toEqual([LIST]);
      expect(read.log).toContain("couldn't comment: the token is read-only");
      // Any other failure warns with gh's message.
      const down = await comment([[]], { FAKE_GH_WRITE_ERROR: 'HTTP 502: Bad Gateway' });
      expect(down.status).toBe(0);
      expect(down.log).toContain("couldn't comment on the pull request: gh: HTTP 502: Bad Gateway");
    });

    test('AC10.2 comments only on pull requests, and only with a report', async () => {
      const push = await comment([[]], { GITHUB_EVENT_NAME: 'push' });
      expect(push.status).toBe(0);
      expect(push.calls).toEqual([]);
      expect(push.log).toContain('layoutsweep comments only on pull_request events, not push.');

      const empty = await comment([[]], {
        REPORT: join(tmpdir(), 'layoutsweep-no-such-report.md'),
      });
      expect(empty.status).toBe(0);
      expect(empty.calls).toEqual([]);
      expect(empty.log).toContain("couldn't comment: layoutsweep wrote no Markdown report");
    });
  });
});

test('every action that action.yml and the workflows use is pinned to a full commit SHA', () => {
  const workflows = join(root, '.github', 'workflows');
  const files = [
    join(root, 'action.yml'),
    ...readdirSync(workflows).map((f) => join(workflows, f)),
  ];
  const uses = files.flatMap((file) =>
    readFileSync(file, 'utf8')
      .split('\n')
      .filter((line) => /^\s*(- )?uses:/.test(line))
      .map((line) => line.trim()),
  );
  expect(uses.length).toBeGreaterThan(0);
  for (const line of uses) {
    // `./` is this repository's own action; every other one names its version in a comment.
    expect(line).toMatch(/uses: (\.\/$|[\w.-]+\/[\w.-]+@[0-9a-f]{40} {2}# v\d)/);
  }
});
