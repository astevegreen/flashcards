> **DRAFT — not legal advice — for owner approval; not published**

# Store and legal drafts

Drafts only. Nothing here is linked from the app, copied into `apps/web/public`, or hosted. Each
file carries the banner above and marks every decision with `[OWNER: ...]`.

| File                                                       | What it is                                                    |
| ---------------------------------------------------------- | ------------------------------------------------------------- |
| [`../legal/privacy-policy.md`](../legal/privacy-policy.md) | Privacy policy, with the Google API Limited Use statement     |
| [`../legal/terms-eula.md`](../legal/terms-eula.md)         | Terms and end-user licence, free tier, unlock, sunset promise |
| [`play-data-safety.md`](play-data-safety.md)               | Play Console Data safety answers, with the code reasoning     |
| [`play-content-rating.md`](play-content-rating.md)         | IARC questionnaire answers (Play and Microsoft Store)         |
| [`play-listing.md`](play-listing.md)                       | Google Play listing text, captions, asset specs               |
| [`microsoft-store-listing.md`](microsoft-store-listing.md) | Microsoft Store listing text, keywords, captions              |

Related existing docs: [`../store-listing-and-sunset.md`](../store-listing-and-sunset.md) (the sunset
promise these drafts quote), [`../licensing.md`](../licensing.md), [`../design_blueprint.md`](../design_blueprint.md)
§12, §13, §16.

## What the owner must fill in

- App name, legal name or entity, postal address (if a store requires it), contact email, website and
  the production domain (all undecided; the drafts use placeholders; package ID
  `app.flashcards.localfirst` stays).
- Governing law and venue, liability cap, the source licence of the final unlocked release.
- Mobile one-time unlock price (Google Play and Apple App Store; desktop is free).
- Decisions listed at the end of `play-data-safety.md` and `play-content-rating.md`, and the target
  age group.
- On mobile (and the hosted web demo), the free tier is **one** free deck, and starter decks don't
  count (owner, 9 Dec 2026, #287; desktop is completely free and unlocked, owner, 13 Dec 2026);
  `FREE_TIER_MAX_DECKS` in `packages/core/src/license/index.ts` says the same. Check
  `docs/store-listing-and-sunset.md` §1 and any listing text against it before they go live.
- Have a lawyer review the privacy policy and terms; publish them at public URLs before submitting.

## Store screenshots

`pnpm screenshots:store` captures Study (front, answer), Decks, Dictionary and Settings from the
sample decks at phone (412x732 at 2.625 = 1081x1921 px), 7-inch tablet (600x960 at 2), 10-inch
tablet (800x1280 at 2) and desktop (1920x1080 and 1366x768). It is separate from `pnpm test:e2e`
and `pnpm verify` (its own config, `playwright.store.config.ts`, and folder, `tests/store-screenshots/`).

```text
pnpm build
E2E_PORT=4404 pnpm screenshots:store
```

(PowerShell: `$env:E2E_PORT = '4404'; pnpm screenshots:store`.) It serves `apps/web/dist` on that port
(default 4404; use your own when worktrees run in parallel), so build first. Output goes to
`store-screenshots-out/<size>/<nn>-<screen>.png`, which is gitignored. The dictionary shot installs the
small starter packs, so re-shoot with real packs before submitting.
