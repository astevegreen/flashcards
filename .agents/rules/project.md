---
trigger: always_on
---

# Flashcards project rules

Read `AGENTS.md` at the repository root before any change, and follow its "Workflow" section: your own branch and worktree from `origin/main`, a pull request into `main`, no `git stash`, `pnpm gate` before you push (the pre-push hook runs fast checks on your changes; CI runs the whole of `pnpm verify` and e2e on the pull request). `GEMINI.md` says what you do once the pull request is open.
