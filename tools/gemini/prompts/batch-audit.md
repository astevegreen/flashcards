Audit the standard-risk changes merged into `main` since the last batch. The material file holds their commits and
diff. They merged on the Claude reviewer, CI and SonarCloud without you; the high-risk paths and rails were left
out, because you read those before they merged. Each blocker you find becomes an issue that a later pull request
fixes. Judge the changes against AGENTS.md (its hard rules and Workflow) and `docs/design_blueprint.md`. Read
surrounding code from disk only where the diff is unclear.

Check:

- `packages/core` purity: no React, DOM, IndexedDB/Dexie, `@flash/platform-web`, `@flash/ui` or `node:*` import
- events are the truth: nothing reads the clock, a random number or the device locale where replay or sync must
  give the same answer on every device; string sorts use `compareCodeUnits`, never `localeCompare`
- the §8 budget: initial study-screen JS stays within 160 KB gzipped, and no web font is added
- §13 security: no raw HTML rendered from note or package content; URL schemes limited to `https:` and `media:`;
  tokens and keys never reach a log, an event, an export or a test snapshot
- local-first: no server, backend database or user account is added; study, browse, edit and local imports still
  work offline
- wrong behaviour, and new behaviour without a test that would fail if the change were reverted
- tests deleted, skipped or loosened

Answer with your findings, at most 10, most important first. Start each with `[blocker]` or `[note]`, then
file:line, what is wrong, and which rule it breaks. A blocker is wrong behaviour, a broken hard rule, a security gap,
or new behaviour with no test: it is filed as an issue, so call something a blocker only when it must be fixed. A
note is a real risk or a missing edge case. No style comments.

If nothing is wrong, answer "No findings."
