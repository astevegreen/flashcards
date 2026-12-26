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
  { store: 'google-play', device: 'phone', width: 412, height: 732, scale: 2.625, touch: true },
  { store: 'google-play', device: 'tablet-7in', width: 600, height: 960, scale: 2, touch: true },
  { store: 'google-play', device: 'tablet-10in', width: 800, height: 1280, scale: 2, touch: true },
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
type ShowcaseDeck = {
  id: string;
  name: string;
  noteTypeId: string;
  language: string;
  layoutId: string;
  rows: ReadonlyArray<
    readonly [string, string, string, string, string, readonly string[], string?]
  >;
};

const SHOWCASE_DECKS: readonly ShowcaseDeck[] = [
  {
    id: 'showcase-ko-hanja',
    name: 'Korean Core + Hanja',
    noteTypeId: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
    language: 'ko',
    layoutId: 'layout:vocab-ko:recognition',
    rows: [
      [
        'ko-1',
        '약속 (約束)',
        'yak-sok',
        'promise; appointment',
        '내일 오후 세 시에 친구와 약속이 있어요.',
        ['TOPIK::1', 'daily'],
        '約 (맺을 약) + 束 (묶을 속)',
      ],
      [
        'ko-2',
        '도서관 (圖書館)',
        'do-seo-gwan',
        'library',
        '주말마다 조용한 도서관에서 한국어를 공부해요.',
        ['TOPIK::1', 'places'],
        '圖 (그림 도) + 書 (글 서) + 館 (집 관)',
      ],
      [
        'ko-3',
        '경험 (經驗)',
        'gyeong-heom',
        'experience',
        '혼자 여행한 것은 정말 값진 경험이었어요.',
        ['TOPIK::2', 'life'],
        '經 (지날 경) + 驗 (시험 험)',
      ],
      [
        'ko-4',
        '준비 (準備)',
        'jun-bi',
        'preparation; getting ready',
        '발표 준비를 미리 끝내서 마음이 편해요.',
        ['TOPIK::1', 'daily'],
        '準 (준할 준) + 備 (갖출 비)',
      ],
    ],
  },
  {
    id: 'showcase-ja-furigana',
    name: 'Japanese Essentials (JA)',
    noteTypeId: BUILTIN_NOTE_TYPE_IDS.VOCAB_JA,
    language: 'ja',
    layoutId: 'layout:vocab-ja:recognition',
    rows: [
      [
        'ja-1',
        '図書館[としょかん]',
        'としょかん',
        'library',
        '毎日[まいにち]図書館[としょかん]で日本語[にほんご]を勉強[べんきょう]します。',
        ['JLPT::N5', 'places'],
      ],
      [
        'ja-2',
        '経験[けいけん]',
        'けいけん',
        'experience',
        '日本[にほん]での留学[りゅうがく]は大切[たいせつ]な経験[けいけん]になりました。',
        ['JLPT::N4', 'life'],
      ],
      [
        'ja-3',
        '季節[きせつ]',
        'きせつ',
        'season (of the year)',
        '私[わたし]の一番[いちばん]好[す]きな季節[きせつ]は秋[あき]です。',
        ['JLPT::N4', 'nature'],
      ],
    ],
  },
  {
    id: 'showcase-zh-pinyin',
    name: 'Mandarin Basics (ZH)',
    noteTypeId: BUILTIN_NOTE_TYPE_IDS.VOCAB_ZH,
    language: 'zh-Hans',
    layoutId: 'layout:vocab-zh:recognition',
    rows: [
      [
        'zh-1',
        '旅行',
        'lǚ xíng',
        'to travel; journey',
        '我[wǒ] 下[xià] 个[ge] 月[yuè] 想[xiǎng] 去[qù] 台北[tái běi] 旅行[lǚ xíng]。',
        ['HSK::2', 'travel'],
      ],
      [
        'zh-2',
        '图书馆',
        'tú shū guǎn',
        'library',
        '这[zhè] 家[jiā] 图书馆[tú shū guǎn] 非常[fēi cháng] 安静[ān jìng]。',
        ['HSK::3', 'places'],
      ],
      [
        'zh-3',
        '习惯',
        'xí guàn',
        'habit; to be accustomed to',
        '每天[měi tiān] 复习[fù xí] 十分钟[shí fēn zhōng] 是[shì] 好[hǎo] 习惯[xí guàn]。',
        ['HSK::3', 'daily'],
      ],
    ],
  },
];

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
  const events = [];
  const reviewCardIds: string[] = [];
  let ts = baseMs;

  for (const deck of SHOWCASE_DECKS) {
    events.push(
      factory.create(
        'DeckCreated',
        {
          deck_id: deck.id,
          name: deck.name,
          note_type_id: deck.noteTypeId,
          language: deck.language,
          created_at: ts,
        },
        ts++,
      ),
    );
    deck.rows.forEach(([key, word, reading, meaning, example, tags, notes], idx) => {
      const noteId = deriveNoteId(deck.id, key);
      const fields: Record<string, string> = { word, reading, meaning, example };
      if (notes) fields['notes'] = notes;
      events.push(
        factory.create(
          'NoteUpserted',
          {
            note_id: noteId,
            deck_id: deck.id,
            source_key: key,
            fields,
            tags: [...tags],
            provenance: { source: 'user', reviewed: true },
            created_order: idx,
          },
          ts++,
        ),
      );
      if (idx > 0) reviewCardIds.push(deriveCardId(noteId, deck.layoutId, 0));
    });
  }

  const dailyCounts = [8, 12, 10, 15, 9, 18, 14, 11, 20, 16, 13, 22, 17, 14];
  const ratings: readonly ReviewRating[] = [3, 3, 4, 3, 3, 2, 3, 4, 3, 1, 3, 3];
  let revSeq = 0;
  for (let dayOffset = 13; dayOffset >= 0; dayOffset--) {
    const dayStart = now - dayOffset * 86_400_000 - 3_600_000;
    const count = dailyCounts[13 - dayOffset] ?? 10;
    for (let j = 0; j < count; j++) {
      const cardId = reviewCardIds[(revSeq + j) % reviewCardIds.length] ?? reviewCardIds[0] ?? '';
      const revAt = dayStart + j * 45_000;
      revSeq += 1;
      events.push(
        factory.create(
          'ReviewRecorded',
          {
            review_id: `store-rev-${revSeq}`,
            card_id: cardId,
            rating: ratings[revSeq % ratings.length] ?? 3,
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

async function seedSnapshot(page: Page, dbName: string, snap: unknown): Promise<void> {
  await page.evaluate(
    async ({ name, payload }) => {
      const openReq = indexedDB.open(name);
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        openReq.onsuccess = () => resolve(openReq.result);
        openReq.onerror = () => reject(openReq.error);
      });
      const tx = db.transaction(['events', 'snapshots', 'kv'], 'readwrite');
      tx.objectStore('events').clear();
      tx.objectStore('snapshots').clear();
      tx.objectStore('snapshots').put({
        key: 'latest',
        value: { snapshot: payload, localSeq: 0, savedAt: Date.now() },
      });
      tx.objectStore('kv').put({ key: 'local_seq_counter', value: 0 });
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    },
    { name: dbName, payload: snap },
  );
}

async function capture(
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

async function revealDeckFullAnswer(
  page: Page,
  deckLabel: string,
  target: StoreTarget,
  theme: ThemeKind,
  index: number,
  slug: string,
): Promise<void> {
  await page.getByLabel('Select deck to study').selectOption({ label: deckLabel });
  await expect(page.getByTestId('study-card')).toBeVisible();
  await page.keyboard.press('Space');
  await expect(page.getByTestId('card-back')).toBeVisible();
  await page.keyboard.press('Space');
  await capture(page, target, theme, index, slug);
}

const showcaseSnapshot = buildShowcaseSnapshot();

TARGETS.forEach((target, targetIdx) => {
  for (const theme of selectedThemes) {
    test(`store screenshots: ${target.store}/${target.device} (${theme})`, async ({ browser }) => {
      mkdirSync(`${OUT}/${target.store}/${target.device}/${theme}`, { recursive: true });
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

      await page.goto(`/?device=${deviceTag}`);
      await expect(page.getByTestId('study-card')).toBeVisible({ timeout: 15_000 });
      await seedSnapshot(page, `flashcards-db-${deviceTag}`, showcaseSnapshot);
      await page.reload();
      await expect(page.getByTestId('study-card')).toBeVisible({ timeout: 15_000 });

      for (const label of ['Dismiss', 'Got it']) {
        const btn = page.getByRole('button', { name: label, exact: true }).first();
        await btn
          .waitFor({ state: 'visible', timeout: 2_000 })
          .then(() => btn.click())
          .catch(() => {});
      }

      // 1-2. Korean + Hanja Study (front & full answer)
      await page.getByLabel('Select deck to study').selectOption({ label: 'Korean Core + Hanja' });
      await expect(page.getByTestId('study-card')).toContainText('약속');
      await capture(page, target, theme, 1, 'study-ko-front');
      await page.keyboard.press('Space');
      await expect(page.getByTestId('card-back')).toBeVisible();
      await page.keyboard.press('Space');
      await capture(page, target, theme, 2, 'study-ko-answer');

      // 3-4. Japanese (furigana) & Mandarin (tone-colored pinyin)
      await revealDeckFullAnswer(
        page,
        'Japanese Essentials (JA)',
        target,
        theme,
        3,
        'study-ja-furigana',
      );
      await revealDeckFullAnswer(page, 'Mandarin Basics (ZH)', target, theme, 4, 'study-zh-pinyin');

      // 5. Decks overview
      await page.getByRole('button', { name: 'Decks' }).first().click();
      await expect(page.getByTestId('import-export-btn')).toBeVisible();
      await capture(page, target, theme, 5, 'decks');

      // 6. Install starter Korean & Hanja packs -> Offline Dictionary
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
      await expect(page.getByTestId('dictionary-home')).toBeVisible({ timeout: 10_000 });
      await capture(page, target, theme, 6, 'dictionary');

      // 7. Stats & 14-day heatmap
      await page.getByRole('button', { name: 'Stats' }).first().click();
      await expect(page.getByRole('heading', { name: /Stats|Statistics/i }).first()).toBeVisible({
        timeout: 10_000,
      });
      await capture(page, target, theme, 7, 'stats');

      await context.close();
    });
  }
});
