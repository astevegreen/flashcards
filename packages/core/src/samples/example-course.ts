import type { EventFactory } from '../events/replay.ts';
import type { KnownEvent } from '../events/types.ts';

export const EXAMPLE_PAGE_1_ID = 'page:example:getting-started';
export const EXAMPLE_PAGE_2_ID = 'page:example:next-steps';
export const EXAMPLE_COURSE_ID = 'course:example:getting-started';

const EXAMPLE_PAGE_1_MARKDOWN = `# Welcome to Lesson Pages

Lesson Pages are **Markdown study guides** that live alongside your flashcard decks.

## What you can put in a page

- Grammar explanations and usage notes
- Vocabulary tables with pronunciation or notes:

| Word | Meaning | Note |
| --- | --- | --- |
| 안녕하세요 | Hello | Polite greeting |
| 감사합니다 | Thank you | Polite thanks |

> **Tip:** Tap **Mark as Read** at the bottom of this page to mark it complete and unlock the next step in a Course!
`;

const EXAMPLE_PAGE_2_MARKDOWN = `# Putting It Together

This second lesson unlocked because you read **Example: How Lesson Pages Work**.

In a real course, each step can be either:
1. A **Lesson Page** (like this guide), or
2. One of your **Flashcard Decks** (unlocked once you finish the prerequisite reading).

You can edit or delete these example items anytime from **Decks**.
`;

/**
 * Builds deterministic events for a small built-in example Course & Lesson Page(s) without
 * creating any decks (so it never counts toward the free-tier deck limit).
 */
export function buildExampleCourseEvents(
  factory: EventFactory,
  nowMs: number,
  existingDeckId?: string,
): KnownEvent[] {
  const events: KnownEvent[] = [
    factory.create(
      'PageUpserted',
      {
        page_id: EXAMPLE_PAGE_1_ID,
        slug: 'example-how-lesson-pages-work',
        title: 'Example: How Lesson Pages Work',
        markdown: EXAMPLE_PAGE_1_MARKDOWN,
        lang: 'ko',
        tags: ['example'],
        source: { kind: 'native' },
      },
      nowMs,
    ),
  ];

  const items: Array<
    | { kind: 'page'; ref_id: string; unlocks_after_page_id?: string }
    | { kind: 'deck'; ref_id: string; unlocks_after_page_id?: string }
  > = [{ kind: 'page', ref_id: EXAMPLE_PAGE_1_ID }];

  if (existingDeckId) {
    items.push({
      kind: 'deck',
      ref_id: existingDeckId,
      unlocks_after_page_id: EXAMPLE_PAGE_1_ID,
    });
  } else {
    events.push(
      factory.create(
        'PageUpserted',
        {
          page_id: EXAMPLE_PAGE_2_ID,
          slug: 'example-putting-it-together',
          title: 'Example: Putting It Together',
          markdown: EXAMPLE_PAGE_2_MARKDOWN,
          lang: 'en',
          tags: ['example'],
          source: { kind: 'native' },
        },
        nowMs,
      ),
    );
    items.push({
      kind: 'page',
      ref_id: EXAMPLE_PAGE_2_ID,
      unlocks_after_page_id: EXAMPLE_PAGE_1_ID,
    });
  }

  events.push(
    factory.create(
      'CourseChanged',
      {
        course: {
          id: EXAMPLE_COURSE_ID,
          name: 'Example: Guided Study Path',
          description:
            'Read the first lesson page to unlock step 2. You can edit or delete this example anytime.',
          items,
        },
      },
      nowMs,
    ),
  );

  return events;
}
