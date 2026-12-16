// CI's `changes` job (owner, 4 Dec 2026, item H): reads a pull request's changed files, NUL-separated, on stdin and
// writes `heavy=false` when every one is a plain doc, so the heavy jobs skip and the required `verify` still passes;
// otherwise `heavy=true`. It lives under .github/ so a change to it is a rail change, audited like the workflow.
// Docs: Markdown or text under docs/, and root-level notes (README.md, THIRD-PARTY-NOTICES.txt). Never a doc: the agent
// instruction files (AGENTS.md, CLAUDE.md, GEMINI.md), anything under a dot folder (.claude/, .agents/, .github/,
// .githooks/), and every other path (code, config, content, packs). An empty list is the full run too.
// It also writes `native=true` when a file can change what the Android and iOS shells build, so CI builds them too,
// and `desktop=true` the same way for the Windows and macOS desktop app.
// Usage: git diff --name-only --no-renames -z <base> <head> | node .github/scripts/ci-changes.mjs >> "$GITHUB_OUTPUT"
import process from 'node:process';

const RAIL_NOTES = new Set(['AGENTS.md', 'CLAUDE.md', 'GEMINI.md']);
// Docs a unit test reads (apps/web/tests/csp.test.ts and headers.test.ts check the CSP the guide prints), so an edit
// to them can fail the tests: the full run.
const TESTED_DOCS = new Set(['docs/setup-gcp-cloudflare.md']);
const TEXT = /\.(md|txt)$/i;

export function isDoc(file) {
  if (!TEXT.test(file) || RAIL_NOTES.has(file) || TESTED_DOCS.has(file)) return false;
  if (!file.includes('/')) return true;
  return file.startsWith('docs/') && !file.split('/').some((part) => part.startsWith('.'));
}

export const heavy = (files) => files.length === 0 || !files.every(isDoc);

// The same paths as native.yml's push trigger (a test compares them). An empty list builds the shells too.
const NATIVE =
  /^(apps\/mobile\/|packages\/capacitor-secure-storage\/|pnpm-lock\.yaml$|\.github\/workflows\/native\.yml$)/;
export const native = (files) => files.length === 0 || files.some((f) => NATIVE.test(f));

// The same for desktop.yml's push trigger and the desktop app.
const DESKTOP =
  /^(apps\/desktop\/|packages\/platform-tauri\/|pnpm-lock\.yaml$|\.github\/workflows\/desktop\.yml$)/;
export const desktop = (files) => files.length === 0 || files.some((f) => DESKTOP.test(f));

// The line the job's log shows: why this pull request gets the full run, or that it is docs-only.
export function reason(files) {
  if (!files.length) return 'Full run: no changed files listed.';
  const others = files.filter((f) => !isDoc(f));
  if (others.length)
    return `Full run: ${others.length} file(s) are not docs, such as ${others[0]}.`;
  return `Docs only (${files.length} file(s)): the heavy jobs skip.`;
}

if (import.meta.main) {
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  const files = text.split('\0').filter(Boolean);
  process.stderr.write(`${reason(files)}\n`);
  process.stdout.write(
    `heavy=${heavy(files)}\nnative=${native(files)}\ndesktop=${desktop(files)}\n`,
  );
}
