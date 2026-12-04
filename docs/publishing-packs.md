# Publishing the dictionary packs

`.github/workflows/publish-packs.yml` builds every pack and deploys them to Cloudflare Pages. It
runs weekly, on a push to `main` that changes the pack scripts, and by hand (Actions > Publish
Static Packs & Starter Decks > Run workflow).

## One-time setup (owner)

The deploy job is skipped until these exist in the repository settings:

- Variable `CLOUDFLARE_PAGES_PROJECT`: the Pages project name.
- Secrets `CLOUDFLARE_API_TOKEN` (Pages: Edit) and `CLOUDFLARE_ACCOUNT_ID`.

The default site is `https://flashcards-packs.pages.dev`; pass `base_url` on a manual run for
another.

## The Korean sources

Most sources download on their own. KRDict and Kaikki don't, so they live as assets of one GitHub
release, tag `manual-sources`, which the workflow reads on every run
(`scripts/packs/manual-sources.mjs`). Name each asset `<source>-<version>.<ext>`; the version
becomes the pack version:

| Source                       | Asset name                      | Get it from                                                                                   |
| ---------------------------- | ------------------------------- | --------------------------------------------------------------------------------------------- |
| KRDict 한국어기초사전 (NIKL) | `krdict-2026-11-19.zip`         | https://krdict.korean.go.kr/kor/mainAction, footer "사전 전체 내려받기" > "XML 전체 내려받기" |
| Kaikki Wiktionary Korean     | `kaikki-ko-2026-10-30.jsonl.gz` | https://kaikki.org/dictionary/Korean/                                                         |

The first time, make the release and upload (the release is public; both sources are share-alike
text, which the licence lets us redistribute with attribution):

```powershell
gh release create manual-sources --title "Manual pack sources" --notes "Hand-downloaded dictionary sources for publish-packs.yml. KRDict: CC BY-SA 2.0 KR (NIKL). Kaikki: CC BY-SA 4.0." --latest=false krdict-2026-11-19.zip
```

To replace an export later, upload the new one and delete the old asset in the same sitting: two
versions of one source fail the build.

```powershell
gh release upload manual-sources krdict-2027-01-15.zip
gh release delete-asset manual-sources krdict-2026-11-19.zip --yes
```

우리말샘 is not read from the release yet: its examples that cite a source (출전) must be dropped
before a pack is built (`docs/follow-ups.md`).

## A pack never disappears by accident

Before a deploy, `scripts/packs/check-pack-continuity.mjs` compares the new `packs.json` with the
live one (at `https://<CLOUDFLARE_PAGES_PROJECT>.pages.dev`, the project the deploy overwrites) and
fails if a live pack is missing, for example because an asset was deleted. To remove a
pack on purpose, run the workflow by hand with `allow_drop` ticked.
