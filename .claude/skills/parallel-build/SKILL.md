---
name: parallel-build
description: Orchestrate two or more build agents at once in this repo (a batch of follow-ups, an overnight run, working the follow-ups down in rounds). Use before starting the second concurrent build agent, or when the owner asks for a batch.
---

You are the **orchestrator**: you dispatch work to build agents, ship each round as **one pull request** with one commit per item, run further rounds on what the merges left behind, and end with a short report. You write no product code, and you keep your context small.

## Dispatch

- **Start each workstream** as its own session (`start_session`, `context: "fresh"`, `use_worktree: true`), or, when the owner is on Remote Control (it refuses `start_session`), as a background `Agent` call that makes its own worktree off `origin/main`. Name a `model` and `effort` on every one: Opus medium for engine, sync, import and native work; Sonnet medium for UI copy, docs and content.
- **At most 4 code-writing agents at once.** Research-only agents don't count. Two workstreams that touch the same files run one after the other.
- **Give each agent a distinct `E2E_PORT`** (4401, 4402, …) **and its own scratch subfolder**: subagents share the session scratchpad, and one agent's scratch file has overwritten another's.
- **Send the child rules below** with every brief.
- **Keep a ledger** at `<scratchpad>/ledger.md`: per workstream, its session or agent id, branch, commit, state (queued / running / committed / in batch / fixing / merged / blocked) and a one-line note, plus the round's batch PR. Update it after every event; after a compaction, read it before anything else.
- **Don't poll.** A session that ends a turn wakes you; a background agent notifies you when done.

## Child rules (send with every brief)

> Read `AGENTS.md` first and follow its "Workflow" section. Your `E2E_PORT` is <port> and your scratch folder is <path>. Done means: the change is built with unit tests (e2e where there is UI); `pnpm verify` passes locally; and your branch, cut from `origin/main`, holds exactly one commit for your item, whose message says what changed, the bundle size before and after, and what could not be verified. Open no PR and don't push to `main`; the orchestrator batches the commits. Don't edit `docs/follow-ups.md` (the orchestrator does, once, at the end). Add no content or data under share-alike or unclear licences. A product decision you hit (design, scope, money, identity, deleting data): pick the least-committal, reversible option, ship it, and list it under "Decisions needed" in your report with your recommendation. Every other choice is technical: make it yourself and list it under "Technical choices" in your report. Don't touch other branches or PRs. Stuck after two real attempts: stop and report what blocks you. Your final message: the branch and commit, the changed line count (tests, lockfiles and generated files apart), a 3–5 line summary, and an "unverified" list.

## Batch, review and merge, per round

1. **Cap the batch at about 600 changed lines**, not counting tests, lockfiles and generated files: agy's Flash timed out on a 401-line deep review. Fill the round in dependency order up to the cap; the rest waits for the next round.
2. **Assemble one branch** off `origin/main` and `git cherry-pick` each finished commit onto it in dependency order. One commit per item stays: never squash them together. Then run `pnpm verify` on the assembled branch (the pre-push hook runs only the fast checks), push it and open one PR for the round, listing each item with its commit, "Decisions needed" and "Technical choices".
3. Check CI yourself with `gh pr checks <n>`. Run a fresh `reviewer` agent on the PR (only the PR number and the items it builds, never your opinion), then `node tools/gemini-audit.mjs pr <n>` and `node tools/sonar-gate.mjs <n>`. On the verdict `second-review`, run a second fresh `reviewer` the same way (CLAUDE.md "Finishing a pull request"). Reviewers find real must-fixes in about half of PRs here.
4. **Collect the findings from all sources and fix them in one push.** Send each blocker to the build agent whose commit it concerns with `SendMessage` (it still has its context); the agent commits the fix on its own branch, and you cherry-pick it onto the batch branch as a separate commit titled `fix(<item>): ...` and push normally. Never rebase or force-push the batch branch: both are the owner's. Two fix passes at most.
5. **A blocked item doesn't hold the batch.** `git revert` its commit on the batch branch (plus its `fix(...)` commits), push, mark it **blocked** in the ledger for the owner, and carry it to the next round. If the revert conflicts because later items build on it, cut a fresh branch off `origin/main`, re-cherry-pick only the items that don't depend on it, and open that as the round's PR.
6. **Merge with `gh pr merge <n> --auto --rebase`**, which keeps one commit per item on `main`, so each item reverts alone. Leave the branch alone if `main` moves; the rebase merge replays it. On a conflict with `main`, re-cherry-pick the items onto a fresh branch off `origin/main` (a merge commit would break the rebase merge). CLAUDE.md "Finishing a pull request" says the same (repo setting `allow_rebase_merge` is on; a merge commit, `--merge`, is off). Never squash a batch.
7. **Fix forward on minor findings**: Sonar issues below major and reviewer or agy notes that aren't blockers go on the next round's list, not into another fix pass.

## Rounds

Fixing items raises new ones, so a run goes in **rounds**, 3 at most. Round 1 is the batch the owner asked for. A round ends when its batch PR is merged and every one of its workstreams is merged or blocked (an agent that stops without a commit counts as blocked).

1. **Triage** every new item the round raised: reviewer and agy notes that did not block, Sonar issues left open, each batch PR's "Decisions needed", and anything an agent found out of scope. Put each in the ledger under its round as one of:
   - **fallout**: a bug, gap or missing test that a batch merged in this run introduced or left half-done;
   - **decision**: needs the owner (design, scope, money, identity, deleting data);
   - **backlog**: everything else, good ideas included.

   A PR's "Technical choices" are settled: they stay in the PR and count as none of the three.
2. **Count the round's net**: items closed (workstreams of this round whose commit merged in the batch; a blocked one does not count) minus new items of all three kinds.
3. **Start the next round** when the round just ended raised fallout, its net is above zero and fewer than 3 rounds have run. Its batch is that fallout alone; decisions and backlog wait for the finish, and a blocked workstream stays with the owner. Otherwise, finish: fallout not yet worked moves to backlog.

## Finish

1. One last small agent, in a docs PR, ticks the merged items off `docs/follow-ups.md`, adds the backlog items (unworked fallout included) under their areas, and adds each decision item, with its recommendation and PR number, to "Owner decisions open" at the top of that file.
2. Final message, short: merged PRs (number and title, with the items each carried), open PRs and blocked items with the reason, each round's closed, added and net counts, why the run stopped and the fallout it left unworked, decisions needed with your recommendation, and what is unverified (devices, signing, real services).
