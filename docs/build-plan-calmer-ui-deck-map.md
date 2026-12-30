# Build plan: calmer interface, then the deck map

**Status:** design agreed with the owner on 2026-12-27; started on 2026-12-29 at the owner's word. Steps 1 to 5 are merged (PRs #382 to #386). The owner split step 6 in four on 2026-12-29 so that the map works for any deck, not only ours: 6a (PR #388), 6b (PR #389), 6c (PR #390) and 6d (PR #391) are done. Step 7, shared Hanja (PR #392), is done too: the owner approved its screens on 2026-12-30. Every step is built.

**Resume with:** "Start the calmer UI and deck map plan" and this file. Code references were read at `5834b310`; check them again before editing.

## What the owner decided (2026-12-27)

1. **Build order for the interface:** quieter study screen first, then simpler deck rows, then closed settings rows that show their values.
2. **The map is per deck.** The deck is the base level, and the map expands outward by topic or subject area. Tags may supply the topics.
3. **What it is for:** opening a deck's map shows how well you are studying and mastering each topic in that deck.
4. **Clickable, if we can ("bonus points"):** seeing a neglected topic, you click it and start studying those cards at once.
5. **Shared Hanja comes last,** to round the map out.
6. **Theme names stay** (Celadon, Dancheong, Indigo, Sakura). They are common names, free for anyone. Don't raise renaming again.

Not decided, so not in this plan: a start screen with the due count and session length. It changes how the app opens.

Assumed, because the owner gave no order between the two halves: the interface work (steps 1 to 3) comes before the map (steps 4 to 7). Step 2 also creates the menu that the map opens from.

## What "clean and simple" means here

Drawn from another study app whose look the owner likes. We borrow ideas only, never its files, text or artwork.

- One main action per screen, in the accent colour. Everything else is quieter or in a menu.
- Large text and generous space. Colour marks meaning, not decoration.
- A closed row tells you its current value, so you open it only to change something.
- Nothing is removed. Every control moved into a menu stays reachable, by keyboard too.

## Steps

Each step is its own branch and pull request.

| Step  | What                                | Size                          | Needs                       |
| ----- | ----------------------------------- | ----------------------------- | --------------------------- |
| 1     | Quieter study screen                | Medium                        | Nothing                     |
| 2     | Simpler deck rows                   | Small to medium               | Nothing                     |
| 3     | Settings rows show values           | Small to medium               | Nothing                     |
| 4     | Topic progress counts (no screen)   | Small to medium               | Nothing                     |
| 5     | Deck map, first version, clickable  | Large                         | 2 and 4                     |
| 6a    | "Group by" on the map               | Medium                        | 5                           |
| 6b    | A useful map for decks without tags | Medium                        | 6a                          |
| 6c    | Imports keep the column name        | Medium                        | Nothing                     |
| 6d    | Topics for the Korean starter deck  | Medium, plus content checking | 6a                          |
| 7     | Shared Hanja on the map             | Medium                        | 6a                          |
| Later | Suggest topics                      | Large                         | 6a, a design with the owner |

### Step 1: Quieter study screen

**Today**, above the card: deck picker, Filter, "SRS · Deck order", Edit (or ⋯ on narrow phones), deck name, three coloured counts, Ruby and Redo. On the card: deck name, card type, Play and 0.75×.

**Target:**

- One slim row: the deck name (tap to change deck), a small count of cards left, and one ⋯ menu. Consider a small undo button too: there is none today, only swipe right, Z or →.
- The ⋯ menu holds Filter, study method and order, Edit note, Ruby, Redo when there is one, and the new / learning / due counts.
- On the card: the prompt and one Play button. Slow playback and the card type go in the menu.
- Rating buttons: a quieter look, with only Good in the accent colour. Again must still be easy to tell apart by its label and position.
- An active filter stays visible as a chip with its ×, so nobody studies a filtered deck without knowing it.
- Keep warnings and anything that needs an answer on screen (missing voice, audio warning, "Check AI card").

**Where:** `packages/ui/src/screens/StudyScreen.tsx` (header, about lines 1060 to 1220), `study/StudyMoreMenu.tsx` (today only Edit, only under 400 px), `study/StudyOptionsBar.tsx`, `study/StudyCard.tsx`, `study/RatingBar.tsx`.

**Watch for:**

- `StudyOptionsBar` also applies the default study method and ends practice sessions in its effects. Those effects must keep running when the menu is closed.
- This screen is in the initial bundle: 137.70 KB of 160 KB after PR #378. Load the menu body lazily.
- Keep the spoken due count (`study-due-counts`), every keyboard shortcut and every swipe action.
- Tests and e2e specs use `study-filter-btn`, `study-options-btn`, `study-edit`, `count-new`, `count-learning` and `count-due`. Keep the ids where the control survives.

**Done when:** at 320, 390 and 1280 px nothing wraps or overflows; every control that existed before can be reached in two taps; all four rating buttons still work when Hard is on.

### Step 2: Simpler deck rows

**Today** each deck shows four to six controls: direction, Draw on some decks, Study, View cards, Add card and Options.

**Target:** the deck name, one quiet line of counts, one **Study** button and a ⋯ menu. The menu holds View cards, Add card, study direction and Draw, and Options. Step 5 adds Map there.

**Where:** `packages/ui/src/screens/LibraryScreen.tsx` (deck row, about lines 1180 to 1325; `DeckLayoutControls`; `DeckOptionsPanel`), with `layout/PopoverMenu.tsx` for the menu.

**Watch for:** keep the "Google Sheet", "Subscribed" and "archived" badges, since "archived" is also an action. Study still opens the overview first when a deck has a description. Many tests press Options directly (`packages/ui/tests/helpers/deck-options.tsx` is the shared helper, so change it there).

### Step 3: Settings rows show their values

**Today** there are section buttons on top, and each closed section describes its contents ("Card text size and theme").

**Target:** all sections closed when you open Settings, each showing live values, and no buttons above them:

| Section           | Example value line                           |
| ----------------- | -------------------------------------------- |
| Study             | 3 rating buttons · Deck order · Reminder off |
| Appearance        | Celadon · Medium text                        |
| Languages & audio | Korean, Japanese · Device voice              |
| Sync & devices    | Google Drive · Synced 5 min ago              |
| Your data         | Last backup 3 days ago                       |
| Advanced          | All off                                      |
| About & legal     | Version 1.0.0                                |

**Where:** `packages/ui/src/settings/SettingsSection.tsx`, `useSettingsSections.ts`, `sectionRequest.ts` (static hints), `screens/SettingsScreen.tsx`.

**Watch for:** `sectionRequest.ts` loads with the study screen, so put the value lines in a separate file that only Settings loads. Links that open a section directly (the sync badge) must still work. Show only values the app really knows: if no backup date is stored, say what is known instead. A sync problem must show on the closed row.

### Step 4: Topic progress counts

A pure function in `packages/core`, no screen. For one deck, it returns a tree of topics, each with its cards counted by state.

**Reuse:**

- Topics: tags on `Note.tags`. `a::b` already means "b inside a" (`packages/core/src/tags/index.ts`: `summarizeTags`, `isTagInSubtree`).
- Cards in a deck: `resolveStatsScope` in `stats/stats.ts`.
- State: `classifyCardMaturity` and `isMatureSchedule` in `stats/stats.ts`, so both use the same 21-day rule. Their numbers still differ on purpose: Statistics also counts suspended and empty cards, and has no Needs work group.

**The four states** (confirmed by the owner on 2026-12-29):

| State      | Rule                                                 | Mark                |
| ---------- | ---------------------------------------------------- | ------------------- |
| Unstudied  | New                                                  | Hollow, dashed ring |
| Studied    | Learning, or in review under 21 days                 | Half filled         |
| Mastered   | In review at 21 days or more                         | Solid with a check  |
| Needs work | Relearning, or 3 or more lapses and not yet Mastered | Notched with "!"    |

Needs work is checked first, then the rest. "Not yet Mastered" is an addition, so that a word you have since learned well doesn't stay marked forever. Three lapses is separate from the leech limit of 8.

**Rules to settle in tests:**

- A card with two topics counts in both topics, but once in the deck total.
- A parent topic counts each card once, even when the card is in two of its children.
- Cards without a tag go in "No topic". The automatic `leech` tag is not a topic, so a card with only that tag goes there too.
- Suspended cards, archived notes, empty cards and switched-off layouts are left out.
- Count cards, not notes, because both directions of a word have their own schedule.
- Sort with `compareCodeUnits`. Time it on 20,000 cards with `pnpm bench`.

### Step 5: The deck map

**Opening it:** ⋯ › Map on a deck row, and a link from Statistics when one deck is chosen. It is a lazy-loaded screen, so the initial bundle should not grow.

**Layout:**

- The deck sits in the centre with its overall progress. Topics branch out around it.
- Tap a topic that has subtopics to move it to the centre; a path at the top ("Korean Core › Food") leads back. Show **one level at a time**, so it stays readable on a phone.
- A bubble's size shows how many cards it has. Its ring is split by the four states. The label gives the name and "12 of 40 mastered".
- With more than about 12 topics, show the largest plus every neglected one, and put the rest under "More topics".
- One topic is marked **Suggested next**: the one with the most Needs work cards; if none has any, the one with the largest unstudied share. Name the reason ("8 words need work").
- Topics never studied, or not studied for 14 days, are marked "Overlooked". 14 days is a first guess. As built, two cases are left out: a deck nobody has studied yet, where every topic would carry the mark, and a topic that is fully mastered.

**Clicking to study (the owner's bonus):** tapping a topic opens a small sheet with its four counts and one main button, **Study this topic**. That is two taps from map to card. The base for it exists:

- `setStudyFilter({ label, filter, scope })` in `packages/ui/src/study/filterStore.ts`, then go to Study.
- The filter is `{ deckIds: [deck], categories: { mode: 'any', tags: [topic] } }`. It already includes subtopics.
- Set `scope.deckId` to the Study deck selection in force after moving to Study, or the filter is dropped.
- **An important gap:** a filter keeps the normal schedule, daily limits and sibling burying (`packages/core/src/study/queue.ts`). A topic can hold many cards and still have none ready today. The button must never open an empty screen: when nothing is ready, offer **Practise these anyway**, using the existing practice session (`buildPracticeQueue`), which leaves the schedule alone. That queue can be empty too, when the other direction of every word was reviewed today; then say "You've practised these today" on the sheet, with no study button.
- "No topic" needs no new filter mode: `noTopicFilter` (`packages/core/src/stats/topic-map.ts`) excludes every top-level topic, and a property test checks that it picks the same cards as the "No topic" group.

**Accessibility and look:** draw with SVG and plain buttons, no chart or graph library. States differ by shape as well as colour. Provide the same data as a list, which is also what screen readers get. Work by keyboard, respect reduced motion, and use the theme's own colours in light and dark.

**Empty states:** a deck without tags shows the deck bubble and "Add tags to see topics here", linking to its cards.

**Done when:** at 320 px, on a deck with 30 topics and in all eight preset themes, labels don't overlap; a topic starts studying in two taps; a deck's four state counts add up to its studyable cards; e2e covers map → topic → study, and the nothing-ready case.

### Step 6: A map for any deck

**Owner, 2026-12-29:** the map must work whatever decks people make or import. Build the general map first, then the Korean topics.

**The problem:** the map reads any deck's tags correctly, but it can't tell which tags are topics. A deck tagged with topic, level and part of speech shows "Food", "Level 2" and "verb" side by side. A deck without tags shows nothing.

**The rule for all of step 6:** the map and import code never names our own decks. The Korean starter deck gets a good map by the same rules as an imported one. (The starter build and upgrade in 6d are about that deck, so they do name it.)

#### 6a: Group by

- A **grouping** is a tag with subtopics that covers at least half of the deck's cards: `topic::food` and `topic::travel` make the grouping "Topic". **All tags** is the map as step 5 built it, and is there for every deck with tags.
- A **Group by** choice on the deck's own level lists them. It is hidden when there is only one.
- The map opens on the best one: a grouping whose name means topic (topic, theme, subject and the like, in the app's languages), else one that covers nearly every card, else All tags. A half-covering branch such as `food::` is offered but never chosen by itself, because it would hide the other topics.
- The choice is remembered for each deck on this device. If that grouping is gone, the map goes back to the best one.
- Cards outside the grouping are listed as "Other cards" and can be studied, so nothing disappears.

#### 6b: Decks without tags

- Group by gets a grouping every deck has: **Deck order**, in sections ("Words 1–25"). A deck without tags opens on it instead of on "Add tags to see topics here".
- Settled: a section is studied by a list of its words (`CardFilter.noteIds`) that only the running session holds. It is never saved or synced, because an older version would ignore it in a Study Set and study the whole deck.
- A section holds 25 words. A deck with more than 12 of them gets larger sections (100, 500, …) that open into smaller ones. A deck of 25 words or fewer has no sections. A suspended word keeps its place, so the other words stay in their sections; deleting one moves the later words up.

#### 6c: Imports keep the column name

- A column of tags keeps its name, in the header's own spelling: 3 in a "Lesson" column becomes `Lesson::3`, which the map groups as "Lesson" (`packages/core/src/import/column-tags.ts`). "Topic 1" and "Topic 2" are both "Topic". A column called "Tags" or "Category" stays plain.
- The mapping step offers both, "Tag under “Lesson”" and "Tag", for every column with a name.
- New imports only. A card that already has the plain tag keeps it when its file is imported again. A sheet or file linked before keeps plain tags; a new link stores the name beside the column (`tag_parent`), so an older version still reads the column as tags. If an older version refreshes such a sheet, it stores plain tags, and those then stay.
- Files imported from a cloud drive have no mapping step and always make a new deck, so they read these columns too. The CLI still ignores them with a warning: building a package again would retag the cards of everyone who has it.

#### 6d: Topics for the Korean starter deck

- Every Korean starter word has one of 12 topics, its level and its part of speech: `Topic::Food & drink`, `Level::Beginner`, `POS::Noun`. The nine parts of speech of the word list are five: Noun, Verb, Adjective, Number, Other. The topics are in `content/starters/ko-topics.json`, the rest in `scripts/starters/tags.mjs`.
- We write our own topic list. KRDict's categories are share-alike (CC BY-SA 2.0 KR), which `content/starters/README.md` rules out.
- A deck added from an older release gets the new tags at launch. A word whose old tags the user changed is left alone, a tag they added stays, and a tag edit made on another device wins whichever arrives first. Study Sets saved with an old tag find the new one too, without being rewritten.
- A nested tag reads as "Topic › Food & drink" wherever it is only shown (`packages/ui/src/components/tagText.ts`). Text boxes keep `Topic::Food & drink`, because that is what is saved.

### Later: Suggest topics

**Owner, 2026-12-29: a planned item, not part of step 6.** For a deck without topics, the app offers to sort its words into topics. You check the suggestions, change what you like, and only then are they saved as ordinary `topic::` tags. The map must never depend on it.

To settle in its design: where suggestions come from. A word list works offline but knows only common words in the languages we cover. AI covers any deck, but sends the words to a service, costs money, and needs the user's own key or agreement.

### Step 7: Shared Hanja

On a topic or word, show other words that share a character: 학교 and 학생 through 學. The data is in the notes' Hanja fields (`duplicateHanjaField` in `packages/core/src/tags/duplicates.ts` finds the field). Show it as a second view, not as extra lines over the topic map, which would get tangled. Start with characters shared by three or more words.

As built (the owner approved the screens on 2026-12-30):

- **Group by** gets a last choice, **Shared Hanja**, on a Korean deck in which three or more words share a character. No map opens on it by itself.
- Each bubble is a character with its reading (學 학). The reading comes from the deck's own words; a character whose words don't show one stands alone. The 12 largest are bubbles, the rest are under More.
- A tap opens the topic sheet with the words that share the character and their meanings, and **Study these words**.
- A word counts under each of its characters, and a word that shares none is not on this view, so the bubbles don't add up to the deck. No character is marked overlooked.
- The grouping code is `packages/core/src/stats/hanja-groups.ts`. Japanese and Chinese decks are left out for now.

## Ask the owner

Only the first affects the early work; the others can wait for their step.

1. **Before step 4: are the four states right?** Answered 2026-12-29: yes. Mastered at 21 days or more, Needs work at 3 misses.
2. **Before step 5: what should a tap on a topic do?** Answered 2026-12-29: open the small sheet, with **Study this topic** on it.
3. **Before step 6: do the deferred tag clean-up now?** Answered 2026-12-29: yes, as part of step 6d.
4. **A map for any deck, or only for the Korean deck?** Answered 2026-12-29: general first, then the Korean topics. "Suggest topics" is a planned item for later.
5. **Before step 6d: are the 12 draft topics right, and do tags read as "Topic › Food"?** Answered 2026-12-30: go ahead with the 12 topics. More can be added in a later release; a user's own decks take their topics from their own tags.

## Checks for every step

- Start from `origin/main` in a new worktree, and follow `AGENTS.md` and the pull request steps in `CLAUDE.md`.
- Give the initial bundle size before and after.
- Show the owner before and after screenshots at phone width before merging steps 1, 2, 3, 5, 6a and 6b, because these are visible design changes.
- Model: Opus at high effort for steps 1, 4, 5, 6a to 6d and 7; Sonnet at medium effort for steps 2 and 3, once step 1 has set the style.
