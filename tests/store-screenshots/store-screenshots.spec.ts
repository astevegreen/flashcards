import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import {
  applyEvents,
  createEmptyState,
  createEventFactory,
} from '../../packages/core/src/events/replay.ts';
import { serializeCollectionState } from '../../packages/core/src/events/snapshot.ts';
import { createHlcState } from '../../packages/core/src/hlc.ts';
import { deriveCardId, deriveNoteId } from '../../packages/core/src/ids.ts';
import { BUILTIN_NOTE_TYPE_IDS } from '../../packages/core/src/model/presets.ts';
import type { ReviewRating } from '../../packages/core/src/model/types.ts';
import { keepSettingsOpen } from '../e2e/helpers/settings.ts';

/**
 * Repeatable store-screenshot generator for Google Play, Apple App Store, and Microsoft Store
 * (Light and Dark themes, curated Korean + Hanja, Japanese + furigana, and Mandarin + pinyin
 * decks with a realistic 14-day study history).
 *
 * Run: `pnpm build && pnpm screenshots:store`
 * Optional filters: `STORE_TARGETS=google-play,apple-app-store,microsoft-store`
 *                   `STORE_THEMES=light,dark`
 * Output: `store-screenshots-out/<store>/<device>/<theme>/<nn>-<screen>.png` (gitignored).
 */
interface StoreTarget {
  store: 'google-play' | 'apple-app-store' | 'microsoft-store';
  device: string;
  width: number;
  height: number;
  scale: number;
  touch: boolean;
}

const ALL_TARGETS: readonly StoreTarget[] = [
  // Google Play: phone (1081x1921, 9:16), 7" tablet (1200x1920), 10" tablet (1600x2560)
  { store: 'google-play', device: 'phone', width: 412, height: 732, scale: 2.625, touch: true },
  { store: 'google-play', device: 'tablet-7in', width: 600, height: 960, scale: 2, touch: true },
  { store: 'google-play', device: 'tablet-10in', width: 800, height: 1280, scale: 2, touch: true },
  // Apple App Store: 6.7" iPhone (1290x2796 @3x), 12.9" iPad (2048x2732 @2x)
  {
    store: 'apple-app-store',
    device: 'iphone-6.7in',
    width: 430,
    height: 932,
    scale: 3,
    touch: true,
  },
  {
    store: 'apple-app-store',
    device: 'ipad-12.9in',
    width: 1024,
    height: 1366,
    scale: 2,
    touch: true,
  },
  // Microsoft Store: desktop 1920x1080 and 1366x768
  {
    store: 'microsoft-store',
    device: 'desktop-1920x1080',
    width: 1920,
    height: 1080,
    scale: 1,
    touch: false,
  },
  {
    store: 'microsoft-store',
    device: 'desktop-1366x768',
    width: 1366,
    height: 768,
    scale: 1,
    touch: false,
  },
];

type ThemeKind = 'light' | 'dark';

const selectedStores = process.env['STORE_TARGETS']
  ? new Set(process.env['STORE_TARGETS'].split(',').map((s) => s.trim()))
  : null;
const selectedThemes: readonly ThemeKind[] = process.env['STORE_THEMES']
  ? (process.env['STORE_THEMES']
      .split(',')
      .map((s) => s.trim())
      .filter((t): t is ThemeKind => t === 'light' || t === 'dark') as ThemeKind[])
  : ['light', 'dark'];

const TARGETS = selectedStores
  ? ALL_TARGETS.filter((t) => selectedStores.has(t.store) || selectedStores.has(t.device))
  : ALL_TARGETS;

const OUT = 'store-screenshots-out';

function buildShowcaseSnapshot() {
  const now = Date.now();
  const baseMs = now - 15 * 86_400_000;
  const state = createEmptyState();
  const factory = createEventFactory('store-seed', 0, createHlcState('store-seed', baseMs));

  const koDeckId = 'showcase-ko-hanja';
  const jaDeckId = 'showcase-ja-furigana';
  const zhDeckId = 'showcase-zh-pinyin';

  const events = [
    factory.create(
      'DeckCreated',
      {
        deck_id: koDeckId,
        name: 'Korean Core + Hanja',
        note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
        language: 'ko',
        created_at: baseMs,
      },
      baseMs,
    ),
    factory.create(
      'DeckCreated',
      {
        deck_id: jaDeckId,
        name: 'Japanese Essentials (JA)',
        note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_JA,
        language: 'ja',
        created_at: baseMs + 1,
      },
      baseMs + 1,
    ),
    factory.create(
      'DeckCreated',
      {
        deck_id: zhDeckId,
        name: 'Mandarin Basics (ZH)',
        note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_ZH,
        language: 'zh-Hans',
        created_at: baseMs + 2,
      },
      baseMs + 2,
    ),
  ];

  const koNotes = [
    {
      key: 'ko-1',
      fields: {
        word: '약속 (約束)',
        reading: 'yak-sok',
        meaning: 'promise; appointment',
        example: '내일 오후 세 시에 친구와 약속이 있어요.',
        notes: '約 (맺을 약) + 束 (묶을 속)',
      },
      tags: ['TOPIK::1', 'daily'],
    },
    {
      key: 'ko-2',
      fields: {
        word: '도서관 (圖書館)',
        reading: 'do-seo-gwan',
        meaning: 'library',
        example: '주말마다 조용한 도서관에서 한국어를 공부해요.',
        notes: '圖 (그림 도) + 書 (글 서) + 館 (집 관)',
      },
      tags: ['TOPIK::1', 'places'],
    },
    {
      key: 'ko-3',
      fields: {
        word: '경험 (經驗)',
        reading: 'gyeong-heom',
        meaning: 'experience',
        example: '혼자 여행한 것은 정말 값진 경험이었어요.',
        notes: '經 (지날 경) + 驗 (시험 험)',
      },
      tags: ['TOPIK::2', 'life'],
    },
    {
      key: 'ko-4',
      fields: {
        word: '준비 (準備)',
        reading: 'jun-bi',
        meaning: 'preparation; getting ready',
        example: '발표 준비를 미리 끝내서 마음이 편해요.',
        notes: '準 (준할 준) + 備 (갖출 비)',
      },
      tags: ['TOPIK::1', 'daily'],
    },
  ];

  const jaNotes = [
    {
      key: 'ja-1',
      fields: {
        word: '図書館[としょかん]',
        reading: 'としょかん',
        meaning: 'library',
        example: '毎日[まいにち]図書館[としょかん]で日本語[にほんご]を勉強[べんきょう]します。',
      },
      tags: ['JLPT::N5', 'places'],
    },
    {
      key: 'ja-2',
      fields: {
        word: '経験[けいけん]',
        reading: 'けいけん',
        meaning: 'experience',
        example: '日本[にほん]での留学[りゅうがく]は大切[たいせつ]な経験[けいけん]になりました。',
      },
      tags: ['JLPT::N4', 'life'],
    },
    {
      key: 'ja-3',
      fields: {
        word: '季節[きせつ]',
        reading: 'きせつ',
        meaning: 'season (of the year)',
        example: '私[わたし]の一番[いちばん]好[す]きな季節[きせつ]は秋[あき]です。',
      },
      tags: ['JLPT::N4', 'nature'],
    },
  ];

  const zhNotes = [
    {
      key: 'zh-1',
      fields: {
        word: '旅行',
        reading: 'lǚ xíng',
        meaning: 'to travel; journey',
        example: '我[wǒ] 下[xià] 个[ge] 月[yuè] 想[xiǎng] 去[qù] 台北[tái běi] 旅行[lǚ xíng]。',
      },
      tags: ['HSK::2', 'travel'],
    },
    {
      key: 'zh-2',
      fields: {
        word: '图书馆',
        reading: 'tú shū guǎn',
        meaning: 'library',
        example: '这[zhè] 家[jiā] 图书馆[tú shū guǎn] 非常[fēi cháng] 安静[ān jìng]。',
      },
      tags: ['HSK::3', 'places'],
    },
    {
      key: 'zh-3',
      fields: {
        word: '习惯',
        reading: 'xí guàn',
        meaning: 'habit; to be accustomed to',
        example: '每天[měi tiān] 复习[fù xí] 十分钟[shí fēn zhōng] 是[shì] 好[hǎo] 习惯[xí guàn]。',
      },
      tags: ['HSK::3', 'daily'],
    },
  ];

  let ts = baseMs + 100;
  const reviewCardIds: string[] = [];
  const addDeckNotes = (
    deckId: string,
    layoutId: string,
    items: readonly { key: string; fields: Record<string, string>; tags: string[] }[],
  ) => {
    items.forEach((item, idx) => {
      const noteId = deriveNoteId(deckId, item.key);
      events.push(
        factory.create(
          'NoteUpserted',
          {
            note_id: noteId,
            deck_id: deckId,
            source_key: item.key,
            fields: item.fields,
            tags: item.tags,
            provenance: { source: 'user', reviewed: true },
            created_order: idx,
          },
          ts++,
        ),
      );
      // Keep the first note in each deck fresh/new for Study front shots; review the rest for Stats.
      if (idx > 0) reviewCardIds.push(deriveCardId(noteId, layoutId, 0));
    });
  };

  addDeckNotes(koDeckId, 'layout:vocab-ko:recognition', koNotes);
  addDeckNotes(jaDeckId, 'layout:vocab-ja:recognition', jaNotes);
  addDeckNotes(zhDeckId, 'layout:vocab-zh:recognition', zhNotes);

  // Seed 14 consecutive days of realistic reviews so Stats & heatmap look genuinely active.
  const dailyCounts = [8, 12, 10, 15, 9, 18, 14, 11, 20, 16, 13, 22, 17, 14];
  const ratings: readonly ReviewRating[] = [3, 3, 4, 3, 3, 2, 3, 4, 3, 1, 3, 3];
  let revSeq = 0;
  for (let dayOffset = 13; dayOffset >= 0; dayOffset--) {
    const dayStart = now - dayOffset * 86_400_000 - 3_600_000;
    const count = dailyCounts[13 - dayOffset] ?? 10;
    for (let j = 0; j < count; j++) {
      const cardId = reviewCardIds[(revSeq + j) % reviewCardIds.length] ?? reviewCardIds[0] ?? '';
      const rating = ratings[revSeq % ratings.length] ?? 3;
      const revAt = dayStart + j * 45_000;
      revSeq += 1;
      events.push(
        factory.create(
          'ReviewRecorded',
          {
            review_id: `store-rev-${revSeq}`,
            card_id: cardId,
            rating,
            reviewed_at: revAt,
            tz_offset: 0,
            duration_ms: 2_800 + (revSeq % 7) * 650,
            answer_mode: 'flip',
            fsrs_params_version: 1,
            resulting_due_at: revAt + 86_400_000,
          },
          revAt,
        ),
      );
    }
  }

  applyEvents(state, events);
  return serializeCollectionState(state);
}

async function shot(
  page: Page,
  target: StoreTarget,
  theme: ThemeKind,
  index: number,
  screen: string,
): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        void document.fonts.ready.then(() => requestAnimationFrame(() => setTimeout(resolve, 350)));
      }),
  );
  await page.screenshot({
    path: `${OUT}/${target.store}/${target.device}/${theme}/${String(index).padStart(2, '0')}-${screen}.png`,
  });
}

const showcaseSnapshot = buildShowcaseSnapshot();

TARGETS.forEach((target, targetIdx) => {
  for (const theme of selectedThemes) {
    test(`store screenshots: ${target.store}/${target.device} (${theme})`, async ({ browser }) => {
      const dir = `${OUT}/${target.store}/${target.device}/${theme}`;
      mkdirSync(dir, { recursive: true });

      // `?device=` accepts up to 32 alphanumeric chars; keep tags short and unique per target/theme.
      const deviceTag = `store${targetIdx}${theme}`;
      const context = await browser.newContext({
        viewport: { width: target.width, height: target.height },
        deviceScaleFactor: target.scale,
        hasTouch: target.touch,
        isMobile: target.touch,
        colorScheme: theme,
      });
      await keepSettingsOpen(context);
      const page = await context.newPage();

      // Boot once to initialize IndexedDB schema, seed the curated showcase collection, then reload.
      await page.goto(`/?device=${deviceTag}`);
      await expect(page.getByTestId('study-card')).toBeVisible({ timeout: 15_000 });
      await page.evaluate(
        async ({ dbName, snap }) => {
          const db = await new Promise<IDBDatabase>((resolve, reject) => {
            const req = indexedDB.open(dbName);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          });
          await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(['events', 'snapshots', 'kv'], 'readwrite');
            tx.objectStore('events').clear();
            tx.objectStore('snapshots').clear();
            tx.objectStore('snapshots').put({
              key: 'latest',
              value: { snapshot: snap, localSeq: 0, savedAt: Date.now() },
            });
            tx.objectStore('kv').put({ key: 'local_seq_counter', value: 0 });
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
          });
          db.close();
        },
        { dbName: `flashcards-db-${deviceTag}`, snap: showcaseSnapshot },
      );

      await page.reload();
      await expect(page.getByTestId('study-card')).toBeVisible({ timeout: 15_000 });

      // Dismiss one-time first-launch banners/hints once async storage checks finish.
      for (const label of ['Dismiss', 'Got it']) {
        const btn = page.getByRole('button', { name: label, exact: true }).first();
        await btn
          .waitFor({ state: 'visible', timeout: 2_000 })
          .then(() => btn.click())
          .catch(() => {});
      }

      // 1-2. Korean + Hanja Study: front and full revealed answer (meaning + example + Hanja note)
      await page.getByLabel('Select deck to study').selectOption({ label: 'Korean Core + Hanja' });
      await expect(page.getByTestId('study-card')).toContainText('약속');
      await shot(page, target, theme, 1, 'study-ko-front');
      await page.keyboard.press('Space');
      await expect(page.getByTestId('card-back')).toBeVisible();
      await page.keyboard.press('Space');
      await shot(page, target, theme, 2, 'study-ko-answer');

      // 3. Japanese with furigana ruby + example revealed
      await page
        .getByLabel('Select deck to study')
        .selectOption({ label: 'Japanese Essentials (JA)' });
      await expect(page.getByTestId('study-card')).toBeVisible();
      await page.keyboard.press('Space');
      await expect(page.getByTestId('card-back')).toBeVisible();
      await page.keyboard.press('Space');
      await shot(page, target, theme, 3, 'study-ja-furigana');

      // 4. Mandarin with tone-colored pinyin + example revealed
      await page.getByLabel('Select deck to study').selectOption({ label: 'Mandarin Basics (ZH)' });
      await expect(page.getByTestId('study-card')).toBeVisible();
      await page.keyboard.press('Space');
      await expect(page.getByTestId('card-back')).toBeVisible();
      await page.keyboard.press('Space');
      await shot(page, target, theme, 4, 'study-zh-pinyin');

      // 5. Decks screen
      await page.getByRole('button', { name: 'Decks' }).first().click();
      await expect(page.getByTestId('import-export-btn')).toBeVisible();
      await shot(page, target, theme, 5, 'decks');

      // 6. Install starter Korean & Hanja packs -> Offline Dictionary screen
      await page.getByRole('button', { name: 'Settings' }).first().click();
      for (const id of ['dict-krdict', 'dict-hanja-unihan']) {
        await expect(page.getByTestId(`pack-row-${id}`)).toBeVisible({ timeout: 15_000 });
        await page.getByTestId(`pack-install-btn-${id}`).click();
        await expect(page.getByTestId(`pack-installed-badge-${id}`)).toBeVisible({
          timeout: 15_000,
        });
      }
      await page.getByRole('button', { name: 'Library', exact: true }).first().click();
      await page.getByTestId('browse-tab-dictionary').click();
      await expect(page.getByTestId('dictionary-panel')).toBeVisible();
      await expect(page.getByTestId('dictionary-home')).toBeVisible({ timeout: 10_000 });
      await shot(page, target, theme, 6, 'dictionary');

      // 7. Stats & 14-day heatmap
      await page.getByRole('button', { name: 'Stats' }).first().click();
      await expect(page.getByRole('heading', { name: /Stats|Statistics/i }).first()).toBeVisible({
        timeout: 10_000,
      });
      await shot(page, target, theme, 7, 'stats');

      await context.close();
    });
  }
});
