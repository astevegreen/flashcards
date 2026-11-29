@AGENTS.md

## Claude Code

AGENTS.md above is shared with Antigravity; keep shared rules there and only Claude-specific ones here.

- **Parallel builds:** run the `parallel-build` skill before starting two or more build agents at once.
- **Handoff:** run `/handoff` when the owner says handoff, wrap up, clear or resume; when the handoff hook says the conversation is past the handoff line; when a task is committed and leaves open questions; or when the next request is unrelated. `/handoff resume` picks a note up in a fresh session.
- **Search** with the `scout` agent ("where is X") or the `Explore` agent ("how does X work"); keep file dumps out of the main context.
- `.claude/settings.json` hooks check each edited file (ESLint, Prettier); no hook runs the tests when you finish. Run `pnpm gate` (the fast set) before you call a step done; the pre-push hook runs `pnpm verify`. Fix the change, not the check.

## Finishing a pull request

Nothing waits for the owner's code review: CI, the `reviewer` agent, Sonar and agy decide, and `git revert` is the net.

1. Before the PR: the `reviewer` agent; fix its blockers. Push (the pre-push hook runs `pnpm verify`; don't run it by hand first) and open the PR, wait for CI and `node tools/sonar-gate.mjs <n>`, then fix everything CI, Sonar and the reviewer found in one push.
2. Last, once: `node tools/gemini-audit.mjs pr <n>`. agy reads the PR before it merges only when it touches a high-risk path (`DEEP_PATHS` in `tools/gemini/rails.mjs`) or a rail (settings, hooks, agents, skills, workflows, git hooks, lint, size or test config, these instruction files); on a rail, the same call asks whether it loosens a check. Any other PR, and Dependabot, prints `merge` without a call. When the owner asked for a loosening in their own words in chat, add `--asked "<their words>"`. Verdict `fix`: fix its blockers in one push and run it again; it then reads only the changes since.
3. Verdict `merge`, no reviewer blocker, and `Sonar: OK`: `gh pr merge <n> --auto --squash`; a batch PR (the `parallel-build` skill) uses `--auto --rebase` instead, so each item stays one revertable commit on `main`. Minor concerns and agy's notes go in a PR comment, or in `docs/follow-ups.md` when they are real work.
4. A blocker left after the fix pass: comment the blockers, label the PR `held` and leave auto-merge off. Verdict `hold` (the audit says the change loosens a check): the same, with a comment starting `Held: rail audit:`, for the owner, unless the owner asked for that loosening in their own words in chat; then quote them in the comment and merge. Verdict `retry` or Sonar exit 2: a machine failure, so run it again later and say so.
5. After a merge, run `node tools/gemini-audit.mjs batch --if-due`: at most once in 20 hours, agy reads what merged into main without it and files an issue for each blocker. Fix those issues like any other.

End with what changed (behaviour, one bullet each), what proves it, follow-ups added, and anything you could not settle.
