import { expect, test, type Page } from '@playwright/test';
import {
  applyEvents,
  createEmptyState,
  createEventFactory,
} from '../../packages/core/src/events/replay.ts';
import { serializeCollectionState } from '../../packages/core/src/events/snapshot.ts';
import { createHlcState } from '../../packages/core/src/hlc.ts';
import { BUILTIN_NOTE_TYPE_IDS } from '../../packages/core/src/model/presets.ts';
import { keepSettingsOpen, newContextKeepingSettingsOpen } from './helpers/settings.ts';

async function waitForServiceWorkerControl(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);
}

async function openBringMyCardsPanel(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Decks' }).first().click();
  await expect(page.locator('h1', { hasText: 'Decks' })).toBeVisible();
  await page.getByTestId('import-export-btn').click();
  await expect(page.getByTestId('bring-my-cards-panel')).toBeVisible();
}

async function pickSyntheticFile(
  page: Page,
  name: string,
  mimeType: string,
  bytes: Buffer,
): Promise<void> {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByTestId('bring-pick-file-btn').click(),
  ]);
  await chooser.setFiles({ name, mimeType, buffer: bytes });
}

function build20kSnapshot() {
  const state = createEmptyState();
  const factory = createEventFactory('seed-20k', 0, createHlcState('seed-20k', 1_000_000));
  const deckId = 'deck-chaos-20k';
  const events = [
    factory.create(
      'DeckCreated',
      {
        deck_id: deckId,
        name: 'Korean 20k Corpus',
        note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
        language: 'ko',
        created_at: 1_000_000,
      },
      1_000_000,
    ),
  ];
  for (let i = 0; i < 20_000; i++) {
    const padded = String(i).padStart(5, '0');
    events.push(
      factory.create(
        'NoteUpserted',
        {
          note_id: `note-20k-${padded}`,
          deck_id: deckId,
          source_key: `ko-${padded}`,
          fields: {
            word: `단어${padded}`,
            meaning: `meaning ${padded}`,
          },
          tags: i % 10 === 0 ? ['TOPIK::20k'] : [],
          provenance: { source: 'import', reviewed: true },
          created_order: i,
        },
        1_000_001 + i,
      ),
    );
  }
  applyEvents(state, events);
  return serializeCollectionState(state);
}

test.beforeEach(({ context }) => keepSettingsOpen(context));

test.describe('Phase 3D chaos & edge-case hardening', () => {
  test('rapid double-tap on rating button records only one review and leaves the next card unrevealed', async ({
    page,
  }) => {
    await page.goto('/?device=chaosdbl');
    await expect(page.getByTestId('study-card')).toBeVisible();
    await page.getByLabel('Select deck to study').selectOption({ label: 'Korean Core + Hanja' });
    await expect(page.getByTestId('count-new')).toHaveText('4');

    const firstFront = await page.getByTestId('study-card').innerText();
    await page.getByRole('button', { name: /Show Answer/i }).click();
    await expect(page.getByTestId('rate-good')).toBeVisible();

    // Fire two synchronous clicks on the same rating button before React commits the next card.
    await page.evaluate(() => {
      const btn = document.querySelector<HTMLButtonElement>('[data-testid="rate-good"]');
      btn?.click();
      btn?.click();
    });

    // Exactly one card rated (4 -> 3), and the next card is still unrevealed.
    await expect(page.getByTestId('count-new')).toHaveText('3');
    await expect(page.getByRole('button', { name: /Show Answer/i })).toBeVisible();
    await expect(page.getByTestId('rate-good')).toHaveCount(0);

    // Undo restores the first card cleanly.
    await page.keyboard.press('z');
    await expect(page.getByTestId('count-new')).toHaveText('4');
    await expect(page.getByTestId('study-card')).toContainText(firstFront.split('\n')[0] ?? '');
  });

  test('CJK IME composing Enter never submits early in Typed or Cloze-typed modes', async ({
    page,
  }) => {
    await page.goto('/?device=chaosime');
    await expect(page.getByTestId('study-card')).toBeVisible();

    // 1. Typed mode (Korean): create a Typed layout for Korean Core + Hanja
    await page.getByRole('button', { name: 'Decks' }).first().click();
    const koRow = page.locator('[data-testid^="deck-row-"]', { hasText: 'Korean Core + Hanja' });
    await koRow.getByRole('button', { name: 'Options' }).click();
    const addForm = koRow.locator('[data-testid^="add-layout-form-"]');
    await addForm.getByLabel('Answer mode').selectOption('typed');
    await addForm.getByLabel('Layout label').fill('Typed IME');
    await addForm.getByLabel('Prompt field').selectOption('meaning');
    await addForm.getByLabel('Answer field').selectOption('word');
    await addForm.locator('[data-testid^="add-layout-submit-"]').click();
    await koRow.getByLabel('Study direction').selectOption('other');
    await koRow.getByRole('button', { name: 'Study' }).click();

    const typedInput = page.getByTestId('typed-answer-input');
    await expect(typedInput).toBeVisible();
    await typedInput.focus();

    // Simulate active IME composition + Enter (both isComposing: true and keyCode: 229).
    await typedInput.evaluate((el) => {
      const input = el as HTMLInputElement;
      input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '학' }));
      input.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          code: 'Enter',
          bubbles: true,
          cancelable: true,
          isComposing: true,
        }),
      );
      const evt229 = new KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        bubbles: true,
        cancelable: true,
      });
      Object.defineProperty(evt229, 'keyCode', { value: 229 });
      input.dispatchEvent(evt229);
    });

    await expect(page.getByTestId('typed-answer-feedback')).toHaveCount(0);
    await expect(page.getByTestId('rate-good')).toHaveCount(0);

    // End composition and press real Enter -> evaluates and reveals.
    await typedInput.evaluate((el) => {
      el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '학교' }));
    });
    await typedInput.fill('학교');
    await typedInput.press('Enter');
    await expect(page.getByTestId('typed-answer-feedback')).toBeVisible();

    // 2. Cloze-typed mode (Japanese Particles Cloze deck)
    await page
      .getByLabel('Select deck to study')
      .selectOption({ label: 'Japanese Particles Cloze (JA)' });
    await page.getByTestId('cloze-toggle-typed').click();
    const clozeInput = page.getByTestId('typed-answer-input');
    await expect(clozeInput).toBeVisible();
    await clozeInput.focus();

    await clozeInput.evaluate((el) => {
      el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: 'わ' }));
      const evt229 = new KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        bubbles: true,
        cancelable: true,
      });
      Object.defineProperty(evt229, 'keyCode', { value: 229 });
      el.dispatchEvent(evt229);
    });

    await expect(page.getByTestId('typed-answer-feedback')).toHaveCount(0);
    await expect(page.getByTestId('cloze-blank-c1')).toBeVisible();

    await clozeInput.evaluate((el) => {
      el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'は' }));
    });
    await clozeInput.fill('は');
    await clozeInput.press('Enter');
    await expect(page.getByTestId('typed-answer-feedback')).toBeVisible();
  });

  test('offline drop mid-sync and concurrent same-note edits converge without data loss', async ({
    browser,
  }) => {
    const context = await newContextKeepingSettingsOpen(browser);
    const pageA = await context.newPage();
    const pageB = await context.newPage();

    await pageA.goto('/?device=chaosconfa');
    await pageB.goto('/?device=chaosconfb');
    await expect(pageA.getByTestId('study-card')).toBeVisible();
    await expect(pageB.getByTestId('study-card')).toBeVisible();

    // Baseline sync on both devices
    for (const p of [pageA, pageB]) {
      await p.getByRole('button', { name: 'Settings' }).first().click();
      await p.getByTestId('sync-now-btn').click();
      await expect(p.getByTestId('sync-status-pill')).toHaveText('Synced');
    }

    await waitForServiceWorkerControl(pageA);
    await waitForServiceWorkerControl(pageB);

    // Drop offline on both devices
    await context.setOffline(true);

    // Attempt sync while offline on Device A: stays safe without crashing
    await pageA.getByTestId('sync-now-btn').click();

    // Edit DIFFERENT fields of the exact same Korean note while offline:
    // Device A updates Meaning; Device B updates Example.
    for (const [p, fieldLabel, newText] of [
      [pageA, /^Meaning/i, 'school (edited on A)'],
      [pageB, /^Example/i, '학교에서 만나요 (edited on B)'],
    ] as const) {
      await p.getByRole('button', { name: 'Study' }).first().click();
      await p.getByLabel('Select deck to study').selectOption({ label: 'Korean Core + Hanja' });
      await p.getByRole('button', { name: 'Edit' }).click();
      const dlg = p.locator('dialog[open]');
      await expect(dlg).toBeVisible();
      await dlg.getByLabel(fieldLabel).first().fill(newText);
      await dlg.getByRole('button', { name: 'Save' }).click();
      await expect(dlg).toHaveCount(0);
    }

    // Back online: sync A -> B -> A so both exchange their offline edits.
    await context.setOffline(false);
    for (const p of [pageA, pageB, pageA]) {
      await p.getByRole('button', { name: 'Settings' }).first().click();
      await p.getByTestId('sync-now-btn').click();
      await expect(p.getByTestId('sync-status-pill')).toHaveText('Synced', { timeout: 15_000 });
    }

    // Both devices must hold BOTH edits on the same note (field-level HLC merge).
    for (const p of [pageA, pageB]) {
      await p.getByRole('button', { name: 'Library', exact: true }).first().click();
      await p.getByPlaceholder(/search/i).fill('학교');
      const list = p.getByTestId('browse-list');
      await expect(list).toContainText('school (edited on A)', { timeout: 10_000 });
      await list.locator('[role="listitem"]').first().click();
      await expect(p.locator('body')).toContainText('학교에서 만나요 (edited on B)');
    }

    await context.close();
  });

  test('malformed .apkg, .xlsx, .flashpkg, and broken CSV fail calmly with zero uncaught errors', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/?device=chaosmalformed');
    await expect(page.getByTestId('study-card')).toBeVisible();
    await openBringMyCardsPanel(page);

    const panel = page.getByTestId('bring-my-cards-panel');
    const feedback = panel.getByRole('status').or(panel.getByRole('alert')).first();
    const resetIfRouted = async () => {
      const btn = page.getByTestId('bring-start-over-btn');
      if (await btn.isVisible()) await btn.click();
    };

    // 1. Corrupt .apkg (invalid bytes and truncated zip header)
    await pickSyntheticFile(
      page,
      'corrupt.apkg',
      'application/octet-stream',
      Buffer.from('not-a-valid-anki-zip'),
    );
    await expect(feedback).toBeVisible({ timeout: 15_000 });
    await resetIfRouted();

    // 2. Corrupt .xlsx
    await pickSyntheticFile(
      page,
      'corrupt.xlsx',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      Buffer.from('PK\x03\x04truncated-broken-xlsx'),
    );
    await expect(feedback).toBeVisible({ timeout: 15_000 });
    await resetIfRouted();

    // 3. Corrupt .flashpkg
    await pickSyntheticFile(
      page,
      'corrupt.flashpkg',
      'application/octet-stream',
      Buffer.from('PK\x03\x04broken-flashpkg-archive'),
    );
    await expect(feedback).toBeVisible({ timeout: 15_000 });
    await resetIfRouted();

    // 4. Broken CSV (unterminated quote / single cell)
    await pickSyntheticFile(
      page,
      'broken.csv',
      'text/csv',
      Buffer.from('"unterminated quote only'),
    );
    await expect(feedback).toBeVisible({ timeout: 15_000 });

    // App remains completely responsive and navigates cleanly back to Study.
    await page.getByRole('button', { name: 'Study' }).first().click();
    await expect(page.getByTestId('study-card')).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('20k-card Library virtualized scroll and search stay responsive without blocking the main thread', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const snapshot = build20kSnapshot();

    // Boot once so Dexie initializes `flashcards-db-chaos20k` schema.
    await page.goto('/?device=chaos20k');
    await expect(page.getByTestId('study-card')).toBeVisible();

    // Seed the 20,000-note snapshot directly into IndexedDB and reload.
    await page.evaluate(async (snap) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('flashcards-db-chaos20k');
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
    }, snapshot);

    await page.reload();
    await expect(page.getByTestId('study-card')).toBeVisible({ timeout: 30_000 });

    // Open Library (Browse)
    await page.getByRole('button', { name: 'Library', exact: true }).first().click();
    const list = page.getByTestId('browse-list');
    await expect(list).toBeVisible();
    await expect(list).toContainText('단어00000', { timeout: 15_000 });

    // Virtualization keeps DOM row count tiny even with 20,000 notes.
    const initialRowCount = await list.locator('[role="listitem"]').count();
    expect(initialRowCount).toBeGreaterThan(0);
    expect(initialRowCount).toBeLessThan(45);

    // Measure scroll responsiveness across 20,000 virtualized rows.
    const scrollStats = await page.evaluate(async () => {
      const el = document.querySelector<HTMLDivElement>('[data-testid="browse-list"]');
      if (!el) throw new Error('missing browse-list');
      const tasks: number[] = [];
      const obs = new PerformanceObserver((l) => {
        for (const e of l.getEntries()) tasks.push(e.duration);
      });
      try {
        obs.observe({ entryTypes: ['longtask'] });
      } catch {
        // ignore
      }
      for (const frac of [0.25, 0.5, 0.75, 0.95]) {
        el.scrollTop = Math.floor(el.scrollHeight * frac);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      }
      obs.disconnect();
      return {
        scrollHeight: el.scrollHeight,
        rowsAtBottom: el.querySelectorAll('[role="listitem"]').length,
        maxScrollLongTaskMs: tasks.length > 0 ? Math.max(...tasks) : 0,
      };
    });

    expect(scrollStats.scrollHeight).toBeGreaterThan(1_000_000);
    expect(scrollStats.rowsAtBottom).toBeGreaterThan(0);
    expect(scrollStats.rowsAtBottom).toBeLessThan(45);
    expect(scrollStats.maxScrollLongTaskMs).toBeLessThan(250);

    // Warm up the search index with first query, then verify exact match and fast subsequent typing.
    const searchInput = page.getByPlaceholder(/search/i);
    await searchInput.fill('단어19876');
    await expect(list).toContainText('단어19876', { timeout: 10_000 });
    await expect(list.locator('[role="listitem"]')).toHaveCount(1);

    // Measure subsequent search keystrokes (must stay well under any noticeable stall).
    await page.evaluate(() => {
      const win = window as unknown as {
        __searchLongTasks?: number[];
        __searchObs?: PerformanceObserver;
      };
      win.__searchLongTasks = [];
      const obs = new PerformanceObserver((l) => {
        for (const e of l.getEntries()) win.__searchLongTasks?.push(e.duration);
      });
      try {
        obs.observe({ entryTypes: ['longtask'] });
      } catch {
        // ignore
      }
      win.__searchObs = obs;
    });

    await searchInput.fill('단어0042');
    await expect(list).toContainText('단어00420', { timeout: 10_000 });
    await searchInput.fill('단어00420');
    await expect(list.locator('[role="listitem"]')).toHaveCount(1);

    const maxSearchLongTaskMs = await page.evaluate(() => {
      const win = window as unknown as {
        __searchLongTasks?: number[];
        __searchObs?: PerformanceObserver;
      };
      win.__searchObs?.disconnect();
      const t = win.__searchLongTasks ?? [];
      return t.length > 0 ? Math.max(...t) : 0;
    });
    expect(maxSearchLongTaskMs).toBeLessThan(250);
  });
});
