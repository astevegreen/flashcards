// `node tools/keep-prs-current.mjs`: merges main into each open pull request that is waiting to auto-merge and is
// behind main. The ruleset "Protect main" requires an up-to-date branch, so without this such a pull request stops as
// "behind" as soon as another one lands. .github/workflows/keep-prs-current.yml runs it.
//
// Skipped: auto-merge off, labelled `held`, and from a fork. The update is always a merge, never a rebase.
// GH_TOKEN reads. UPDATE_TOKEN (a GitHub App installation token) writes: a push made with a workflow's own
// GITHUB_TOKEN leaves CI waiting for someone to approve its run, so without UPDATE_TOKEN nothing is updated and the
// pull requests that are behind are only listed.
// Exit 0 when every pull request was updated or only needs a person (a conflict, a head that moved); 1 on any other
// failure, after trying the rest.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const API = 'https://api.github.com';
const BASE = 'main';
const PAGE = 100;
const DEPENDABOT = 'dependabot[bot]';
// What update-branch answers (422) when there is nothing to do here: the next push to main or the pull request's own
// author settles it. Any other refusal (a missing permission, say) fails the run.
const NOT_OURS = /merge conflict|expected.head.sha|no new commits/i;

// Why a pull request (as GitHub's REST list returns it) is left alone; null when it qualifies.
export function skipReason(pr, repo) {
  if (!pr.auto_merge) return 'auto-merge off';
  if (pr.labels.some((label) => label.name.toLowerCase() === 'held')) return 'held';
  // A deleted fork has no head repository.
  if (pr.head.repo?.full_name.toLowerCase() !== repo.toLowerCase()) return 'from a fork';
  return null;
}

// One GitHub REST call: { status, json }.
async function call(fetch, token, method, url, body) {
  const res = await fetch(`${API}/${url}`, {
    method,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'user-agent': 'keep-prs-current',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    // An empty body (204) or a page that is not JSON: the status says what happened.
  }
  return { status: res.status, json };
}

const refused = (what, { status, json }) =>
  new Error(`${what}: HTTP ${status} ${json?.message ?? ''}`.trim());

async function openPulls(get, repo) {
  const pulls = [];
  for (let page = 1; ; page++) {
    const res = await get(
      `repos/${repo}/pulls?state=open&base=${BASE}&per_page=${PAGE}&page=${page}`,
    );
    if (res.status !== 200) throw refused('listing open pull requests', res);
    pulls.push(...res.json);
    if (res.json.length < PAGE) return pulls;
  }
}

async function behindBy(get, repo, sha) {
  const res = await get(`repos/${repo}/compare/${BASE}...${sha}?per_page=1`);
  if (res.status !== 200) throw refused('comparing with main', res);
  return res.json.behind_by;
}

// Merges main into one pull request's branch: { updated } or { why } when it is left for a person.
async function update(send, repo, pr) {
  if (pr.user?.login === DEPENDABOT) {
    // Dependabot stops rebasing a branch someone else pushed to, unless that commit says `[dependabot skip]`, which
    // lets it force-push over the commit when it next rebases. update-branch takes no message, so merge by name.
    const res = await send('POST', `repos/${repo}/merges`, {
      base: pr.head.ref,
      head: BASE,
      commit_message: `Merge branch '${BASE}' into ${pr.head.ref} [dependabot skip]`,
    });
    if (res.status === 201) return { updated: true };
    if (res.status === 204) return { why: 'already up to date' };
    if (res.status === 409) return { why: 'merge conflict' };
    throw refused('merging main into the branch', res);
  }
  const res = await send('PUT', `repos/${repo}/pulls/${pr.number}/update-branch`, {
    expected_head_sha: pr.head.sha,
  });
  if (res.status === 202) return { updated: true };
  if (res.status === 422 && NOT_OURS.test(res.json?.message ?? ''))
    return { why: res.json.message };
  throw refused('updating the branch', res);
}

// A GitHub Actions annotation; a newline would end it early.
const annotation = (level, text) => `::${level}::${text.replace(/[\r\n]+/g, ' ')}`;

// Runs the whole pass; returns the exit code. fetch and log stand in for the network and the console in the tests.
export async function keepCurrent({
  repo,
  readToken,
  updateToken,
  fetch = globalThis.fetch,
  log = console.log,
}) {
  const get = (url) => call(fetch, readToken, 'GET', url);
  const send = (method, url, body) => call(fetch, updateToken, method, url, body);
  const waiting = [];
  let failed = false;
  for (const pr of await openPulls(get, repo)) {
    const skip = skipReason(pr, repo);
    if (skip) {
      log(`#${pr.number}: skipped, ${skip}`);
      continue;
    }
    try {
      const behind = await behindBy(get, repo, pr.head.sha);
      if (behind === 0) log(`#${pr.number}: up to date`);
      else if (!updateToken) waiting.push(`#${pr.number}`);
      else {
        const { updated, why } = await update(send, repo, pr);
        if (updated) log(`#${pr.number}: merged ${BASE} in (it was ${behind} behind)`);
        else log(annotation('warning', `#${pr.number}: not updated: ${why}`));
      }
    } catch (error) {
      failed = true;
      log(annotation('error', `#${pr.number}: ${error.message}`));
    }
  }
  if (waiting.length > 0)
    log(
      annotation(
        'warning',
        `Behind ${BASE} and waiting to auto-merge: ${waiting.join(', ')}. Nothing was updated: no GitHub App token. ` +
          'Set it up as .github/workflows/keep-prs-current.yml describes, or press "Update branch" on each.',
      ),
    );
  return failed ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { GITHUB_REPOSITORY: repo, GH_TOKEN: readToken, UPDATE_TOKEN: updateToken } = process.env;
  if (!repo || !readToken) {
    console.error(
      'usage: GITHUB_REPOSITORY=<owner>/<repo> GH_TOKEN=<token> [UPDATE_TOKEN=<token>]',
    );
    process.exit(1);
  }
  process.exitCode = await keepCurrent({ repo, readToken, updateToken });
}
