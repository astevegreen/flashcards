// Keeping behind pull requests current, with GitHub's API stood in for: no test touches the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { API, keepCurrent, skipReason } from './keep-prs-current.mjs';

const REPO = 'owner/repo';

const pull = (number, over = {}) => ({
  number,
  auto_merge: { merge_method: 'squash' },
  labels: [],
  user: { login: 'greenbean-agent[bot]' },
  head: { ref: `feat/${number}`, sha: `sha${number}`, repo: { full_name: REPO } },
  ...over,
});

// A GitHub that lists `pulls`, answers each compare with `behind[sha]` (default 2) and each write with `write(request)`.
function github(pulls, { behind = {}, write = () => [202, { message: 'Updating' }] } = {}) {
  const writes = [];
  const reads = [];
  const fetch = async (url, { method, headers, body }) => {
    const target = url.slice(`${API}/repos/${REPO}/`.length);
    const reply = (status, json) => ({
      status,
      json: async () => {
        if (json === undefined) throw new SyntaxError('no body');
        return json;
      },
    });
    if (method !== 'GET') {
      const request = { method, target, body: JSON.parse(body), auth: headers.authorization };
      writes.push(request);
      return reply(...write(request));
    }
    reads.push({ target, auth: headers.authorization });
    if (target.startsWith('pulls?')) {
      const page = Number(new URL(url).searchParams.get('page'));
      return reply(200, pulls.slice((page - 1) * 100, page * 100));
    }
    const sha = /^compare\/main\.\.\.(\w+)/.exec(target)[1];
    return reply(200, { behind_by: behind[sha] ?? 2 });
  };
  return { fetch, writes, reads };
}

async function run(gh, { updateToken = 'write-token' } = {}) {
  const lines = [];
  const code = await keepCurrent({
    repo: REPO,
    readToken: 'read-token',
    updateToken,
    fetch: gh.fetch,
    log: (line) => lines.push(line),
  });
  return { code, out: lines.join('\n') };
}

test('only an auto-merge pull request of this repository without `held` qualifies', () => {
  assert.equal(skipReason(pull(1), REPO), null);
  assert.equal(skipReason(pull(1), 'Owner/Repo'), null);
  assert.equal(skipReason(pull(1, { auto_merge: null }), REPO), 'auto-merge off');
  assert.equal(skipReason(pull(1, { labels: [{ name: 'Held' }] }), REPO), 'held');
  assert.equal(skipReason(pull(1, { labels: [{ name: 'dependencies' }] }), REPO), null);
  for (const repo of [{ full_name: 'stranger/repo' }, null])
    assert.equal(
      skipReason(pull(1, { head: { ref: 'main', sha: 'x', repo } }), REPO),
      'from a fork',
    );
});

test('a behind pull request gets main merged in with the app token, pinned to the head that was seen', async () => {
  const gh = github([pull(1), pull(2)], { behind: { sha2: 0 } });
  const { code, out } = await run(gh);
  assert.equal(code, 0);
  assert.deepEqual(gh.writes, [
    {
      method: 'PUT',
      target: 'pulls/1/update-branch',
      body: { expected_head_sha: 'sha1' },
      auth: 'Bearer write-token',
    },
  ]);
  assert.ok(gh.reads.every((r) => r.auth === 'Bearer read-token'));
  assert.match(out, /#1: merged main in \(it was 2 behind\)/);
  assert.match(out, /#2: up to date/);
});

test('a skipped pull request is neither compared nor updated', async () => {
  const gh = github([
    pull(1, { auto_merge: null }),
    pull(2, { labels: [{ name: 'held' }] }),
    pull(3, { head: { ref: 'x', sha: 'sha3', repo: { full_name: 'stranger/repo' } } }),
  ]);
  const { code, out } = await run(gh);
  assert.equal(code, 0);
  assert.deepEqual(gh.writes, []);
  assert.equal(gh.reads.length, 1);
  assert.match(out, /#2: skipped, held/);
});

test('without an app token nothing is updated and the pull requests behind are listed', async () => {
  const gh = github([pull(1), pull(2), pull(3)], { behind: { sha2: 0 } });
  const { code, out } = await run(gh, { updateToken: '' });
  assert.equal(code, 0);
  assert.deepEqual(gh.writes, []);
  assert.match(out, /^::warning::Behind main and waiting to auto-merge: #1, #3\. Nothing was/m);
});

test('without an app token and nothing behind, there is no warning', async () => {
  const { out } = await run(github([pull(1)], { behind: { sha1: 0 } }), { updateToken: '' });
  assert.doesNotMatch(out, /::warning::/);
});

test('a Dependabot branch is merged by name, with the message that lets Dependabot keep rebasing', async () => {
  const gh = github([pull(7, { user: { login: 'dependabot[bot]' } })], {
    write: () => [201, { sha: 'merge' }],
  });
  const { code } = await run(gh);
  assert.equal(code, 0);
  assert.deepEqual(gh.writes[0].body, {
    base: 'feat/7',
    head: 'main',
    commit_message: "Merge branch 'main' into feat/7 [dependabot skip]",
  });
  assert.equal(gh.writes[0].method, 'POST');
  assert.equal(gh.writes[0].target, 'merges');
});

test('a conflict or a head that moved is a warning, not a failure', async () => {
  const answers = {
    'pulls/1/update-branch': [422, { message: 'merge conflict between base and head' }],
    'pulls/2/update-branch': [422, { message: "expected head sha didn't match current head ref." }],
    merges: [409, { message: 'Merge conflict' }],
  };
  const gh = github([pull(1), pull(2), pull(3, { user: { login: 'dependabot[bot]' } })], {
    write: (r) => answers[r.target],
  });
  const { code, out } = await run(gh);
  assert.equal(code, 0);
  assert.equal(out.match(/::warning::#\d: not updated/g).length, 3);
});

test('a Dependabot branch that is already current answers with no body', async () => {
  const gh = github([pull(1, { user: { login: 'dependabot[bot]' } })], { write: () => [204] });
  const { code, out } = await run(gh);
  assert.equal(code, 0);
  assert.match(out, /#1: not updated: already up to date/);
});

test('any other refusal fails the run, after the rest were tried', async () => {
  const gh = github([pull(1), pull(2), pull(3, { user: { login: 'dependabot[bot]' } })], {
    write: (r) => {
      if (r.target === 'merges') return [403, { message: 'Resource not accessible' }];
      if (r.target === 'pulls/1/update-branch')
        return [422, { message: 'refusing to allow a GitHub App\nto update workflow' }];
      return [202, {}];
    },
  });
  const { code, out } = await run(gh);
  assert.equal(code, 1);
  assert.equal(gh.writes.length, 3);
  assert.match(out, /^::error::#1: updating the branch: HTTP 422 refusing .* App to update/m);
  assert.match(out, /^::error::#3: merging main into the branch: HTTP 403/m);
  assert.match(out, /#2: merged main in/);
});

test('every page of open pull requests is read', async () => {
  const pulls = Array.from({ length: 101 }, (_, i) => pull(i + 1, { auto_merge: null }));
  pulls[100] = pull(101);
  const gh = github(pulls);
  await run(gh);
  assert.deepEqual(
    gh.writes.map((w) => w.target),
    ['pulls/101/update-branch'],
  );
});

test('a list that cannot be read throws', async () => {
  const fetch = async () => ({ status: 502, json: async () => ({ message: 'Bad Gateway' }) });
  await assert.rejects(run({ fetch }), /listing open pull requests: HTTP 502 Bad Gateway/);
});

test('without a repository or a read token the command line refuses', () => {
  const r = spawnSync(process.execPath, [path.join(import.meta.dirname, 'keep-prs-current.mjs')], {
    encoding: 'utf8',
    env: { ...process.env, GH_TOKEN: '', GITHUB_REPOSITORY: '' },
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /usage:/);
});

test('the workflow runs this script, with a read-only GITHUB_TOKEN and every action pinned', () => {
  const yml = readFileSync(
    path.join(import.meta.dirname, '..', '.github', 'workflows', 'keep-prs-current.yml'),
    'utf8',
  ).replaceAll('\r\n', '\n');
  assert.match(yml, /run: node tools\/keep-prs-current\.mjs\n/);
  assert.match(yml, /\npermissions:\n {2}contents: read\n {2}pull-requests: read\n\n/);
  // First-party actions by major tag, as in ci.yml; the one that is handed a private key by commit.
  assert.match(yml, /actions\/create-github-app-token@[0-9a-f]{40} # v\d/);
  // The key stays readable by runs on main only (the environment's branch rule).
  assert.match(yml, /\n {4}environment:\n {6}name: branch-updater\n/);
});
