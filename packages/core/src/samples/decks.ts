import type { EventFactory } from '../events/replay.ts';
import type { KnownEvent } from '../events/types.ts';
import { deriveNoteId, FLASH_NAMESPACE_UUID, uuidv5 } from '../ids.ts';
import { BUILTIN_NOTE_TYPE_IDS } from '../model/presets.ts';
import type { Provenance } from '../model/types.ts';

interface SampleDeckSeed {
  slug: string;
  name: string;
  noteTypeId: string;
  language: string;
  notes: Array<{
    key: string;
    fields: Record<string, string>;
    tags: string[];
    provenance?: Provenance;
  }>;
}

const SAMPLE_DECK_SEEDS: readonly SampleDeckSeed[] = [
  {
    slug: 'sample-ko-vocab',
    name: 'Korean Core + Hanja',
    noteTypeId: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
    language: 'ko',
    notes: [
      {
        key: 'ko-1',
        fields: {
          word: '학교 (學校)',
          hanja: '學 배울 학 · 校 학교 교',
          meaning: 'school',
          example: '매일 아침 학교에 가요.',
          notes: 'Common Hanja compound word.',
        },
        tags: ['topik-1', 'hanja', 'daily'],
      },
      {
        key: 'ko-2',
        fields: {
          word: '도서관 (圖書館)',
          hanja: '圖 그림 도 · 書 글 서 · 館 집 관',
          meaning: 'library',
          example: '도서관에서 한국어를 공부해요.',
          notes: '',
        },
        tags: ['topik-1', 'hanja', 'places'],
      },
      {
        key: 'ko-3',
        fields: {
          word: '약속 (約束)',
          hanja: '約 맺을 약 · 束 묶을 속',
          meaning: 'promise; appointment',
          example: '친구와 저녁 약속이 있어요.',
          notes: '',
        },
        tags: ['topik-1', 'daily'],
      },
      {
        key: 'ko-4',
        fields: {
          word: '경험 (經驗)',
          hanja: '經 지날 경 · 驗 시험 험',
          meaning: 'experience',
          example: '좋은 경험이었어요.',
          notes: '',
        },
        tags: ['topik-2', 'hanja'],
      },
    ],
  },
  {
    slug: 'sample-ja-vocab',
    name: 'Japanese Essentials (JA)',
    noteTypeId: BUILTIN_NOTE_TYPE_IDS.VOCAB_JA,
    language: 'ja',
    notes: [
      {
        key: 'ja-1',
        fields: {
          word: '日本[にほん]',
          reading: 'にほん',
          meaning: 'Japan',
          example: '私[わたし]の日本[にほん]の友達[ともだち]です。',
          notes: 'Also read にっぽん (Nippon).',
        },
        tags: ['jlpt-n5', 'geography'],
      },
      {
        key: 'ja-2',
        fields: {
          word: '勉強[べんきょう]',
          reading: 'べんきょう',
          meaning: 'study',
          example: '毎日[まいにち]日本語[にほんご]を勉強[べんきょう]します。',
          notes: 'Suru verb (勉強する).',
        },
        tags: ['jlpt-n5', 'verbs'],
      },
      {
        key: 'ja-3',
        fields: {
          word: '{今日|きょう}',
          reading: 'きょう',
          meaning: 'today',
          example: '{今日|きょう}は天気[てんき]がいいですね。',
          notes: 'A special reading: 今日 is read きょう as a whole word, not kanji by kanji.',
        },
        tags: ['jlpt-n5', 'time'],
      },
    ],
  },
  {
    slug: 'sample-zh-vocab',
    name: 'Mandarin Basics (ZH)',
    noteTypeId: BUILTIN_NOTE_TYPE_IDS.VOCAB_ZH,
    language: 'zh-Hans',
    notes: [
      {
        key: 'zh-1',
        fields: {
          word: '学习',
          reading: 'xue2 xi2',
          meaning: 'to study; to learn',
          example: '我每天学习中文。',
          notes: '学 (xué) means to learn; 习 (xí) means to practise.',
        },
        tags: ['hsk-1', 'verbs'],
      },
      {
        key: 'zh-2',
        fields: {
          word: '旅行',
          reading: 'lv3 xing2',
          meaning: 'to travel; trip',
          example: '我喜欢去日本旅行。',
          notes: '旅 is lǚ: the ü keeps its dots after l and n (also 女 nǚ).',
        },
        tags: ['hsk-2', 'travel'],
      },
      {
        key: 'zh-3',
        fields: {
          word: '朋友',
          reading: 'peng2 you5',
          meaning: 'friend',
          example: '他是我的好朋友。',
          notes: 'Say péngyou: the second syllable is light, in the neutral tone.',
        },
        tags: ['hsk-1', 'people'],
      },
    ],
  },
  {
    slug: 'sample-en-vocab',
    name: 'English Idioms (EN)',
    noteTypeId: BUILTIN_NOTE_TYPE_IDS.SENTENCE,
    language: 'en',
    notes: [
      {
        key: 'en-1',
        fields: {
          sentence: 'A penny for your thoughts [informal]',
          reading: 'idiom',
          translation: 'Used to ask someone what they are thinking about.',
          notes: 'A friendly way to ask someone who seems lost in thought.',
        },
        tags: ['idioms', 'en'],
      },
      {
        key: 'en-2',
        fields: {
          sentence: 'Bite the bullet',
          reading: 'idiom',
          translation: 'Face a difficult or unpleasant situation with courage.',
          notes: '',
        },
        tags: ['idioms', 'en'],
      },
    ],
  },
  {
    slug: 'sample-ja-cloze',
    name: 'Japanese Particles Cloze (JA)',
    noteTypeId: BUILTIN_NOTE_TYPE_IDS.CLOZE,
    language: 'ja',
    notes: [
      {
        key: 'ja-cloze-1',
        fields: {
          text: '私[わたし]{{c1::は::topic}}東京[とうきょう]{{c2::に::destination}}行[い]きます。',
          meaning: 'I am going to Tokyo.',
          notes: 'は marks the topic; に marks the destination.',
        },
        tags: ['jlpt-n5', 'particles', 'cloze'],
      },
      {
        key: 'ja-cloze-2',
        fields: {
          text: 'りんご{{c1::も::also}}バナナ{{c1::も::also}}好[す]きです。',
          meaning: 'I like both apples and bananas.',
          notes: 'AもBも means both A and B; も takes the place of は or が.',
        },
        tags: ['jlpt-n5', 'particles', 'cloze'],
      },
      {
        key: 'ja-cloze-3',
        fields: {
          text: '猫[ねこ]{{c1::が::subject}}机[つくえ]の上[うえ]にいます。',
          meaning: 'A cat is on top of the desk.',
          notes: 'With いる or ある, が marks who or what is there: 猫がいます, there is a cat.',
        },
        tags: ['jlpt-n5', 'particles', 'ai-draft'],
        provenance: { source: 'ai', reviewed: false },
      },
    ],
  },
];

export const SAMPLE_LESSON_PAGE_SLUG = 'ja-particles-wa-ga';

const SAMPLE_LESSON_PAGE_MARKDOWN = `# Japanese Particles: は vs が

Understanding the difference between topic marker **は** and subject marker **が** unlocks natural Japanese sentences.

| Particle | Role | Quick Cue |
| --- | --- | --- |
| は (wa) | Topic marker | "As for X…" (known context) |
| が (ga) | Subject marker | Introduces new or emphasized subject |

Tap to hear a polite sentence: ::say[食[た]べます]{lang=ja}

:::example
私[わたし]は学生[がくせい]です。{今日|きょう}は雨[あめ]が降[ふ]っています。
---
I am a student. Today it is raining.
:::

:::note
In a single sentence, **は** sets the stage ("As for today…") while **が** highlights the specific phenomenon ("rain is falling").
:::

:::warning
Even though は is written with the hiragana character **ha**, as a topic particle it is always pronounced **wa**.
:::

## Quick Practice

::cards{deck="Japanese Particles Cloze (JA)" tag="particles"}

::deck-link{deck="Japanese Particles Cloze (JA)"}`;

/**
 * Fixed baseline epoch for dev-mode sample deck seeding so auto-seeds across
 * multiple simulated devices (`?device=a` / `?device=b`) never overwrite real
 * user edits via LWW regardless of tab boot order.
 */
export const SAMPLE_SEED_EPOCH_MS = Date.UTC(2025, 0, 1, 0, 0, 0);

/** A built-in sample deck, as offered by first-run onboarding (pick a language, then a deck). */
export interface SampleDeckInfo {
  slug: string;
  name: string;
  /** BCP 47 deck language (`ko`, `ja`, `zh-Hans`, `en`). */
  language: string;
  noteCount: number;
}

/** The built-in sample decks, in display order. */
export const SAMPLE_DECKS: readonly SampleDeckInfo[] = SAMPLE_DECK_SEEDS.map((seed) => ({
  slug: seed.slug,
  name: seed.name,
  language: seed.language,
  noteCount: seed.notes.length,
}));

/** The deck id a sample deck slug always gets (deterministic, so re-seeding never duplicates). */
export function sampleDeckId(slug: string): string {
  return uuidv5(FLASH_NAMESPACE_UUID, slug);
}

const SAMPLE_CLOZE_DECK_SLUG = 'sample-ja-cloze';

export interface BuildSampleDeckOptions {
  /** Only these sample decks (default: all). The lesson page and course need the cloze deck. */
  deckSlugs?: readonly string[];
}

/**
 * Generates deterministic seed events for the built-in sample decks (`ko`, `ja`, `zh-Hans`, `en`),
 * plus Phase 4 sample Cloze deck, Lesson Page, and Course.
 */
export function buildSampleDeckEvents(
  eventFactory: EventFactory,
  nowMs: number = SAMPLE_SEED_EPOCH_MS,
  options: BuildSampleDeckOptions = {},
): KnownEvent[] {
  const events: KnownEvent[] = [];
  const wanted = options.deckSlugs === undefined ? undefined : new Set(options.deckSlugs);
  const seeds = SAMPLE_DECK_SEEDS.filter((seed) => wanted?.has(seed.slug) ?? true);

  for (const seed of seeds) {
    const deckId = uuidv5(FLASH_NAMESPACE_UUID, seed.slug);
    events.push(
      eventFactory.create(
        'DeckCreated',
        {
          deck_id: deckId,
          name: seed.name,
          note_type_id: seed.noteTypeId,
          language: seed.language,
          source: { kind: 'native' },
          created_at: nowMs,
        },
        nowMs,
      ),
    );

    for (let i = 0; i < seed.notes.length; i++) {
      const note = seed.notes[i];
      if (!note) continue;
      const noteId = deriveNoteId(deckId, note.key);
      events.push(
        eventFactory.create(
          'NoteUpserted',
          {
            note_id: noteId,
            deck_id: deckId,
            source_key: note.key,
            fields: note.fields,
            tags: note.tags,
            provenance: note.provenance ?? { source: 'user', reviewed: true },
            created_order: i,
          },
          nowMs,
        ),
      );
    }
  }

  if (wanted && !wanted.has(SAMPLE_CLOZE_DECK_SLUG)) return events;

  // Sample Lesson Page (Phase 4 §2.3)
  const samplePageId = uuidv5(FLASH_NAMESPACE_UUID, `page:sample:${SAMPLE_LESSON_PAGE_SLUG}`);
  const clozeDeckId = sampleDeckId(SAMPLE_CLOZE_DECK_SLUG);
  events.push(
    eventFactory.create(
      'PageUpserted',
      {
        page_id: samplePageId,
        slug: SAMPLE_LESSON_PAGE_SLUG,
        title: 'Japanese Particles: は vs が',
        markdown: SAMPLE_LESSON_PAGE_MARKDOWN,
        lang: 'ja',
        tags: ['jlpt-n5', 'particles', 'grammar'],
        source: { kind: 'native' },
      },
      nowMs,
    ),
  );

  // Sample Course linking the Lesson Page -> unlocked Cloze Deck
  const sampleCourseId = uuidv5(FLASH_NAMESPACE_UUID, 'course:sample-ja-particles');
  events.push(
    eventFactory.create(
      'CourseChanged',
      {
        course: {
          id: sampleCourseId,
          name: 'Japanese Particles Mini-Course',
          description: 'Read the short は vs が guide to unlock the particle cloze practice deck.',
          items: [
            { kind: 'page', ref_id: samplePageId },
            { kind: 'deck', ref_id: clozeDeckId, unlocks_after_page_id: samplePageId },
          ],
        },
      },
      nowMs,
    ),
  );

  return events;
}
