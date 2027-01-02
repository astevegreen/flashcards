import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as process from 'node:process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyEvents,
  buildSampleDeckEvents,
  cardFilterToStatsFilter,
  createEmptyState,
  createEventFactory,
  createHlcState,
  deriveCardId,
  deriveNoteId,
  filterCards,
  FLASH_NAMESPACE_UUID,
  uuidv5,
  type FlashEvent,
  type ReviewRating,
} from '../../../packages/core/src/index.ts';
import { importFlashpkg } from '../../../packages/core/src/import/flashpkg.ts';
import {
  computeCollectionStats,
  computeFilteredCollectionStats,
  type CollectionStats,
} from '../../../packages/core/src/stats/index.ts';
import {
  encodeDeviceHead,
  encodeEventsSegment,
  encodeManifest,
  SYNC_V1_PREFIX,
} from '../../../packages/core/src/sync/index.ts';
import {
  buildFamilyCatalogJson,
  buildPackageFromDirectory,
  buildPackageFromSpec,
  enrichPackageWithAudio,
  handleMcpRequest,
  loadCollectionFromMirror,
  processInboxFolder,
  runCli,
  validateArtifactBytes,
  validateFile,
} from '../src/index.ts';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Phase 7 tools/cli & Local MCP Server (§7.1, §10.3)', () => {
  it('build + validate: compiles directory of CSV decks and Markdown pages with --ai provenance', () => {
    const workDir = makeTempDir('flash-cli-build-');
    writeFileSync(
      join(workDir, 'flashpkg.config.json'),
      JSON.stringify({
        package_id: 'pkg:korean-starter',
        name: 'Korean Starter',
        version: '1.2.0',
        author: 'AI Author',
        license: 'CC0-1.0',
        language: 'ko',
      }),
    );
    writeFileSync(
      join(workDir, 'greetings.csv'),
      'Word,Meaning,Tags\n안녕하세요,hello,basics\n감사합니다,thank you,basics\n',
    );
    writeFileSync(
      join(workDir, 'intro.md'),
      '---\nslug: intro-hangul\ntitle: Intro to Hangul\nlang: ko\ntags: [guide]\n---\n\n# Hangul\n\n::say[안녕하세요]{lang=ko}\n',
    );

    const outPkg = join(workDir, 'dist', 'korean-starter.flashpkg');
    const built = buildPackageFromDirectory(workDir, {
      outPath: outPkg,
      aiProvenance: true,
    });

    expect(built.packageId).toBe('pkg:korean-starter');
    expect(built.decksCount).toBe(1);
    expect(built.notesCount).toBe(2);
    expect(built.pagesCount).toBe(1);
    expect(existsSync(outPkg)).toBe(true);

    const validated = validateFile(outPkg);
    expect(validated.valid).toBe(true);
    expect(validated.kind).toBe('flashpkg');
    expect(validated.summary['notes']).toBe(2);
    expect(validated.summary['pages']).toBe(1);

    // Confirm AI provenance was stamped onto every note inside the archive
    const st = createEmptyState();
    const factory = createEventFactory('verify', 0, createHlcState('verify', 1000));
    const imported = importFlashpkg(readFileSync(outPkg), st, factory, { nowMs: 1000 });
    applyEvents(st, imported.events);
    for (const note of st.notes.values()) {
      expect(note.provenance).toEqual({ source: 'ai', reviewed: false });
    }

    // Validate catalog JSON & CSV & invalid input handling
    const catalogJson = buildFamilyCatalogJson({
      name: 'Family Catalog',
      packages: [
        {
          package_id: 'pkg:korean-starter',
          title: 'Korean Starter',
          description: 'Basics',
          url: 'https://packs.example.test/korean-starter.flashpkg',
          version: '1.2.0',
          languages: ['ko'],
        },
      ],
    });
    const catCheck = validateArtifactBytes('index.json', new TextEncoder().encode(catalogJson));
    expect(catCheck.valid).toBe(true);
    expect(catCheck.kind).toBe('family-catalog');

    const badZipCheck = validateArtifactBytes('broken.flashpkg', new Uint8Array([1, 2, 3]));
    expect(badZipCheck.valid).toBe(false);
  });

  it('audio: pre-generates 1.0x clips, content-hashes media/<sha256>.mp3, and attaches media:<sha256> to notes', async () => {
    const built = buildPackageFromSpec({
      packageId: 'pkg:audio-demo',
      name: 'Audio Demo',
      nowMs: 2000,
      decks: [
        {
          name: 'Korean Audio Deck',
          language: 'ko',
          notes: [
            { id: 'k1', fields: { word: '사랑', meaning: 'love' } },
            { id: 'k2', fields: { word: '사랑', meaning: 'affection (duplicate text)' } },
            { id: 'k3', fields: { word: '감사', meaning: 'gratitude' } },
          ],
        },
      ],
    });

    const enriched = await enrichPackageWithAudio(built.bytes, {
      provider: 'mock',
      nowMs: 3000,
    });

    // k1 & k2 share identical normalized text -> 2 unique syntheses + 1 reused clip
    expect(enriched.generatedCount).toBe(2);
    expect(enriched.reusedCount).toBe(1);
    expect(enriched.totalMediaCount).toBe(2);

    const st = createEmptyState();
    const factory = createEventFactory('verify', 0, createHlcState('verify', 3000));
    const imported = importFlashpkg(enriched.bytes, st, factory, { nowMs: 3000 });
    applyEvents(st, imported.events);

    expect(imported.extractedMedia.length).toBe(2);
    const notes = [...st.notes.values()];
    expect(notes.length).toBe(3);
    for (const n of notes) {
      expect(n.fields['audio']).toMatch(/^media:[0-9a-f]{64}$/);
    }
    const k1 = notes.find((n) => n.source_key === 'k1');
    const k2 = notes.find((n) => n.source_key === 'k2');
    expect(k1?.fields['audio']).toBe(k2?.fields['audio']);
  });

  it('inbox: scans Inbox/, imports .flashpkg + .csv + .md, and moves processed files to Inbox/imported/', () => {
    const inboxDir = makeTempDir('flash-inbox-');
    const pkg = buildPackageFromSpec({
      packageId: 'pkg:inbox-pkg',
      name: 'Inbox Pkg',
      decks: [
        {
          name: 'Hanja',
          language: 'ko',
          notes: [{ id: 'h1', fields: { word: '학교', meaning: 'school' } }],
        },
      ],
    });
    writeFileSync(join(inboxDir, 'sample.flashpkg'), pkg.bytes);
    writeFileSync(join(inboxDir, 'extra-ko.csv'), 'Word,Meaning\n우산,umbrella\n');
    writeFileSync(
      join(inboxDir, 'particles.md'),
      '---\ntitle: Particles\n---\n\nExplanation of 은/는.\n',
    );
    writeFileSync(join(inboxDir, 'invalid.flashpkg'), new Uint8Array([9, 8, 7]));

    const outConsolidated = join(inboxDir, 'imported', 'merged.flashpkg');
    const res = processInboxFolder(inboxDir, {
      outPackagePath: outConsolidated,
      aiProvenance: true,
      language: 'ko',
      nowMs: 5000,
    });

    expect(res.processed.sort()).toEqual(['extra-ko.csv', 'particles.md', 'sample.flashpkg']);
    expect(res.failed.length).toBe(1);
    expect(res.failed[0]?.file).toBe('invalid.flashpkg');

    expect(existsSync(join(inboxDir, 'sample.flashpkg'))).toBe(false);
    expect(existsSync(join(inboxDir, 'imported', 'sample.flashpkg'))).toBe(true);
    expect(existsSync(join(inboxDir, 'imported', 'extra-ko.csv'))).toBe(true);
    expect(existsSync(join(inboxDir, 'imported', 'particles.md'))).toBe(true);
    // Failed file stays in Inbox for manual inspection
    expect(existsSync(join(inboxDir, 'invalid.flashpkg'))).toBe(true);

    expect(res.state.decks.size).toBe(2);
    expect(res.state.notes.size).toBe(2);
    expect(res.state.pages.size).toBe(1);
    expect(existsSync(outConsolidated)).toBe(true);
  });

  it('inbox: a second file of the same name is studied after the first', () => {
    const inboxDir = makeTempDir('flash-inbox-twice-');
    writeFileSync(join(inboxDir, 'lesson.csv'), 'Word,Meaning\n하나,one\n둘,two\n');
    writeFileSync(join(inboxDir, 'lesson.tsv'), 'Word\tMeaning\n셋\tthree\n넷\tfour\n');
    const res = processInboxFolder(inboxDir, { language: 'ko', nowMs: 5000 });
    const words = [...res.state.notes.values()]
      .sort((a, b) => a.created_order - b.created_order)
      .map((n) => n.fields['word']);
    expect(words).toEqual(['하나', '둘', '셋', '넷']);
  });

  it('inbox: new decks start on the collection Settings card order', () => {
    const inboxDir = makeTempDir('flash-inbox-order-');
    const pkg = buildPackageFromSpec({
      packageId: 'pkg:inbox-order',
      name: 'Inbox Order',
      decks: [{ name: 'Hanja', language: 'ko', notes: [{ id: 'h1', fields: { word: '학교' } }] }],
    });
    writeFileSync(join(inboxDir, 'sample.flashpkg'), pkg.bytes);
    writeFileSync(join(inboxDir, 'extra-ko.csv'), 'Word,Meaning\n우산,umbrella\n');
    const state = createEmptyState();
    applyEvents(state, [
      createEventFactory('prefs', 0, createHlcState('prefs', 1000)).create(
        'PreferencesChanged',
        { preferences: { study_order: 'random' } },
        1000,
      ),
    ]);
    const res = processInboxFolder(inboxDir, { language: 'ko', nowMs: 5000, state });
    const creates = res.events.filter((e) => e.type === 'DeckCreated');
    expect(creates).toHaveLength(2);
    for (const e of creates) {
      expect(e.payload).toMatchObject({ settings: { new_card_order: 'random' } });
    }
    for (const d of res.state.decks.values()) expect(d.settings.new_card_order).toBe('random');
  });

  it('inbox without an output package leaves every file in the inbox (C27)', () => {
    const inboxDir = makeTempDir('flash-inbox-noout-');
    writeFileSync(join(inboxDir, 'extra-ko.csv'), 'Word,Meaning\n우산,umbrella\n');
    const res = processInboxFolder(inboxDir, { language: 'ko', nowMs: 5000 });
    expect(res.processed).toEqual(['extra-ko.csv']);
    expect(res.archived).toBe(false);
    expect(existsSync(join(inboxDir, 'extra-ko.csv'))).toBe(true);
    expect(existsSync(join(inboxDir, 'imported', 'extra-ko.csv'))).toBe(false);
  });

  it('inbox moves nothing when writing the output package fails (C27)', () => {
    const inboxDir = makeTempDir('flash-inbox-badout-');
    writeFileSync(join(inboxDir, 'extra-ko.csv'), 'Word,Meaning\n우산,umbrella\n');
    const unwritable = join(inboxDir, 'no-such-dir', 'out.flashpkg');
    expect(() =>
      processInboxFolder(inboxDir, { outPackagePath: unwritable, language: 'ko', nowMs: 5000 }),
    ).toThrow();
    expect(existsSync(join(inboxDir, 'extra-ko.csv'))).toBe(true);
    expect(existsSync(join(inboxDir, 'imported', 'extra-ko.csv'))).toBe(false);
  });

  it('flash-cli inbox without -o warns and leaves the files in place (C27)', async () => {
    const inboxDir = makeTempDir('flash-inbox-cli-');
    writeFileSync(join(inboxDir, 'extra-ko.csv'), 'Word,Meaning\n우산,umbrella\n');
    const stderr: string[] = [];
    const stdout: string[] = [];
    const errSpy = vi
      .spyOn(process.stderr, 'write')
      .mockImplementation((chunk: string | Uint8Array) => stderr.push(String(chunk)) > 0);
    const outSpy = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation((chunk: string | Uint8Array) => stdout.push(String(chunk)) > 0);
    try {
      expect(await runCli(['inbox', inboxDir, '--lang', 'ko'])).toBe(0);
    } finally {
      errSpy.mockRestore();
      outSpy.mockRestore();
    }
    expect(stderr.join('')).toContain('-o');
    expect(JSON.parse(stdout.join(''))).toMatchObject({
      processed: ['extra-ko.csv'],
      archived: false,
    });
    expect(existsSync(join(inboxDir, 'extra-ko.csv'))).toBe(true);
  });

  it('mcp: get_stats legacy totals agree with the core stats after a note is archived', () => {
    const factory = createEventFactory('device-a', 0, createHlcState('device-a', 1000));
    const deckId = 'deck-ko-archive';
    const noteId = deriveNoteId(deckId, 'n1');
    const events = [
      factory.create(
        'DeckCreated',
        {
          deck_id: deckId,
          name: 'Korean Core',
          note_type_id: 'preset:vocab-ko',
          language: 'ko',
          created_at: 1000,
        },
        1000,
      ),
      factory.create(
        'NoteUpserted',
        {
          note_id: noteId,
          deck_id: deckId,
          source_key: 'n1',
          fields: { word: '학교', meaning: 'school' },
          tags: [],
          provenance: { source: 'user', reviewed: true },
          created_order: 0,
        },
        1001,
      ),
    ];
    const seeded = createEmptyState();
    applyEvents(seeded, events);
    const card = [...seeded.cards.values()].find((c) => c.note_id === noteId);
    expect(card).toBeDefined();
    events.push(
      factory.create(
        'ReviewRecorded',
        {
          review_id: 'rev-archived',
          card_id: card?.id ?? '',
          rating: 3,
          reviewed_at: 2000,
          tz_offset: 0,
          duration_ms: 1000,
          answer_mode: 'flip',
          fsrs_params_version: 0,
          resulting_due_at: 2000 + 86_400_000,
        },
        2000,
      ),
      factory.create('NoteArchived', { note_id: noteId }, 3000),
    );
    const state = createEmptyState();
    applyEvents(state, events);
    expect(state.reviewsByCard.size).toBeGreaterThan(0);

    const resp = handleMcpRequest(
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'get_stats', arguments: { tzOffsetMinutes: 0 } },
      },
      { state, nowMs: () => 5000 },
    );
    const data = (
      resp?.result as {
        structuredContent: {
          totalCards: number;
          totalReviews: number;
          retentionEstimate: number | null;
          stats: CollectionStats;
        };
      }
    ).structuredContent;
    expect(data.stats.totals.reviews).toBe(0);
    expect(data.totalReviews).toBe(data.stats.totals.reviews);
    expect(data.retentionEstimate).toBeNull();
    expect(data.totalCards).toBe(data.stats.totals.cards);
  });

  it('mcp: reads sync/v1 mirror and exposes list_decks, get_weak_cards, get_stats, and propose_package', () => {
    const mirrorRoot = makeTempDir('flash-sync-mirror-');
    const inboxDir = makeTempDir('flash-mcp-inbox-');
    const syncV1 = join(mirrorRoot, SYNC_V1_PREFIX);
    const devDir = join(syncV1, 'devices', 'device-a');
    mkdirSync(devDir, { recursive: true });

    const factory = createEventFactory('device-a', 0, createHlcState('device-a', 1000));
    const deckId = 'deck-ko-1';
    const noteId1 = deriveNoteId(deckId, 'n1');
    const noteId2 = deriveNoteId(deckId, 'n2');
    const events = [
      factory.create(
        'DeckCreated',
        {
          deck_id: deckId,
          name: 'Korean Core',
          note_type_id: 'preset:vocab-ko',
          language: 'ko',
          created_at: 1000,
        },
        1000,
      ),
      factory.create(
        'NoteUpserted',
        {
          note_id: noteId1,
          deck_id: deckId,
          source_key: 'n1',
          fields: { word: '경험', meaning: 'experience' },
          tags: ['vocab'],
          provenance: { source: 'user', reviewed: true },
          created_order: 0,
        },
        1001,
      ),
      factory.create(
        'NoteUpserted',
        {
          note_id: noteId2,
          deck_id: deckId,
          source_key: 'n2',
          fields: { word: '약속', meaning: 'promise' },
          tags: ['vocab'],
          provenance: { source: 'ai', reviewed: false },
          created_order: 1,
        },
        1002,
      ),
    ];

    // Derive card IDs by applying events first, then append a lapsed ReviewRecorded
    const tmpState = createEmptyState();
    applyEvents(tmpState, events);
    const weakCard = [...tmpState.cards.values()].find((c) => c.note_id === noteId1);
    expect(weakCard).toBeDefined();
    if (weakCard) {
      events.push(
        factory.create(
          'ReviewRecorded',
          {
            review_id: 'rev-1',
            card_id: weakCard.id,
            rating: 1,
            reviewed_at: 2000,
            tz_offset: 0,
            duration_ms: 1500,
            answer_mode: 'flip',
            fsrs_params_version: 0,
            resulting_due_at: 2060,
          },
          2000,
        ),
      );
    }

    writeFileSync(
      join(syncV1, 'manifest.json'),
      encodeManifest({
        collection_id: 'col-1',
        format_version: 1,
        min_app_version: '0.1.0',
        created_at: 1000,
      }),
    );
    writeFileSync(join(devDir, 'seg-000001.jsonl.gz'), encodeEventsSegment(events));
    writeFileSync(
      join(devDir, 'head.json'),
      encodeDeviceHead({
        device_id: 'device-a',
        last_segment: 1,
        last_seq: events.length,
        updated_at: 2000,
      }),
    );

    const loadedState = loadCollectionFromMirror(mirrorRoot);
    expect(loadedState.decks.size).toBe(1);
    expect(loadedState.notes.size).toBe(2);

    const ctx = { mirrorPath: mirrorRoot, inboxDir, nowMs: () => 5000 };

    const initResp = handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'initialize' }, ctx);
    expect(initResp?.result).toBeTruthy();

    const listToolsResp = handleMcpRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, ctx);
    const toolNames = (listToolsResp?.result as { tools: Array<{ name: string }> }).tools.map(
      (t) => t.name,
    );
    expect(toolNames).toEqual([
      'list_decks',
      'search_notes',
      'get_weak_cards',
      'get_stats',
      'propose_package',
    ]);

    const decksResp = handleMcpRequest(
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'list_decks', arguments: {} },
      },
      ctx,
    );
    const decksData = (
      decksResp?.result as {
        structuredContent: { decks: Array<{ name: string; needsReviewCount: number }> };
      }
    ).structuredContent;
    expect(decksData.decks[0]?.name).toBe('Korean Core');
    expect(decksData.decks[0]?.needsReviewCount).toBe(1);

    const weakResp = handleMcpRequest(
      {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'get_weak_cards', arguments: { limit: 5 } },
      },
      ctx,
    );
    const weakData = (
      weakResp?.result as { structuredContent: { cards: Array<{ frontPreview: string }> } }
    ).structuredContent;
    expect(weakData.cards.length).toBe(1);
    expect(weakData.cards[0]?.frontPreview).toBe('경험');

    const statsResp = handleMcpRequest(
      { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'get_stats', arguments: {} } },
      ctx,
    );
    const statsData = (
      statsResp?.result as {
        structuredContent: { totalNotes: number; totalReviews: number; needsReviewNotes: number };
      }
    ).structuredContent;
    expect(statsData.totalNotes).toBe(2);
    expect(statsData.totalReviews).toBe(1);
    expect(statsData.needsReviewNotes).toBe(1);

    // `stats` is the shared core Phase 11 module, identical to what the Stats screen renders.
    const fullStats = (
      statsResp?.result as {
        structuredContent: { stats: CollectionStats; retentionEstimate: number };
      }
    ).structuredContent;
    expect(fullStats.retentionEstimate).toBe(0);
    expect(fullStats.stats).toEqual(
      computeCollectionStats(loadedState, {
        nowMs: 5000,
        tzOffsetMinutes: -new Date(5000).getTimezoneOffset(),
      }),
    );
    expect(fullStats.stats.totals).toMatchObject({ reviews: 1, passed: 0, timeMs: 1500 });
    expect(fullStats.stats.maturity.total).toBe(2);
    expect(fullStats.stats.heatmap.days.length).toBe(365);

    const filteredResp = handleMcpRequest(
      {
        jsonrpc: '2.0',
        id: 51,
        method: 'tools/call',
        params: {
          name: 'get_stats',
          arguments: { deckIds: ['missing-deck'], tzOffsetMinutes: 540, heatmapDays: 7 },
        },
      },
      ctx,
    );
    const filtered = (
      filteredResp?.result as {
        structuredContent: { totalReviews: number; stats: CollectionStats };
      }
    ).structuredContent;
    // Legacy fields stay collection-wide; `stats` honours the deck filter and windows.
    expect(filtered.totalReviews).toBe(1);
    expect(fullStats.stats.totals.reviews).toBe(statsData.totalReviews);
    expect(filtered.stats.deckIds).toEqual([]);
    expect(filtered.stats.totals.reviews).toBe(0);
    expect(filtered.stats.heatmap.days.length).toBe(7);

    const proposeResp = handleMcpRequest(
      {
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: {
          name: 'propose_package',
          arguments: {
            name: 'AI Weak-Card Drill',
            language: 'ko',
            notes: [{ fields: { word: '경험하다', meaning: 'to experience' }, tags: ['ai-drill'] }],
          },
        },
      },
      ctx,
    );
    const proposeData = (
      proposeResp?.result as { structuredContent: { path: string; aiProvenance: boolean } }
    ).structuredContent;
    expect(proposeData.aiProvenance).toBe(true);
    expect(existsSync(proposeData.path)).toBe(true);
    expect(validateFile(proposeData.path).valid).toBe(true);
  });

  it('mcp: get_weak_cards and get_stats take the Phase 9 filter and match the core ranking / Stats screen', () => {
    const factory = createEventFactory('device-a', 0, createHlcState('device-a', 1000));
    const events: FlashEvent[] = buildSampleDeckEvents(factory, 1000);
    const koDeck = uuidv5(FLASH_NAMESPACE_UUID, 'sample-ko-vocab');
    const jaDeck = uuidv5(FLASH_NAMESPACE_UUID, 'sample-ja-vocab');
    const rec = (key: string) =>
      deriveCardId(deriveNoteId(koDeck, key), 'layout:vocab-ko:recognition', 0);
    const DAY = 86_400_000;
    const now = Date.UTC(2026, 2, 10, 3, 0, 0);
    let n = 0;
    const review = (cardId: string, rating: ReviewRating, at: number) => {
      n += 1;
      events.push(
        factory.create(
          'ReviewRecorded',
          {
            review_id: `rev-${n}`,
            card_id: cardId,
            rating,
            reviewed_at: at,
            tz_offset: 540,
            duration_ms: 1000 + n,
            answer_mode: 'flip',
            fsrs_params_version: 0,
            resulting_due_at: at,
          },
          at,
        ),
      );
    };
    // 학교 (#daily): 2 lapses; 도서관 (#places): 1 lapse; 약속: reviewed, never failed.
    for (const [key, lapses] of [
      ['ko-1', 2],
      ['ko-2', 1],
      ['ko-3', 0],
    ] as const) {
      let t = now - 30 * DAY;
      review(rec(key), 3, t);
      review(rec(key), 3, (t += 600_000));
      for (let i = 0; i < lapses; i++) {
        review(rec(key), 1, (t += 5 * DAY));
        review(rec(key), 3, (t += 600_000));
      }
    }
    const state = createEmptyState();
    applyEvents(state, events);
    const ctx = { state, nowMs: () => now };
    const call = (name: string, args: Record<string, unknown>) =>
      (
        handleMcpRequest(
          { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
          ctx,
        )?.result as { structuredContent: Record<string, unknown> }
      ).structuredContent;
    const weakIds = (args: Record<string, unknown>) =>
      (call('get_weak_cards', args)['cards'] as Array<{ cardId: string }>).map((c) => c.cardId);

    // Unfiltered ranking is the core `hardest` ranking (compareHardestCards).
    const filterCtx = { nowMs: now, tzOffsetMinutes: 540 };
    expect(weakIds({ tzOffsetMinutes: 540 })).toEqual(
      filterCards(state, { performance: { hardest: 20 } }, filterCtx).map((c) => c.id),
    );
    expect(weakIds({ tzOffsetMinutes: 540 }).slice(0, 2)).toEqual([rec('ko-1'), rec('ko-2')]);
    expect(weakIds({ limit: 1 })).toEqual([rec('ko-1')]);

    // Filtered by category, by failures, and by a deck that contradicts the filter.
    const places = { categories: { mode: 'any', tags: ['places'] } };
    expect(weakIds({ filter: places })).toEqual([rec('ko-2')]);
    expect(weakIds({ filter: { performance: { minAgainCount: 1 } } })).toEqual([
      rec('ko-1'),
      rec('ko-2'),
    ]);
    expect(weakIds({ deckId: jaDeck, filter: { deckIds: [koDeck] } })).toEqual([]);
    expect(
      weakIds({ deckId: koDeck, filter: { categories: { mode: 'none', tags: ['daily'] } } }),
    ).toEqual([rec('ko-2')]);

    // get_stats: the filter compiles through the same bridge as the Stats screen.
    const stats = call('get_stats', { tzOffsetMinutes: 540, filter: places })[
      'stats'
    ] as CollectionStats;
    expect(stats).toEqual(
      computeCollectionStats(state, {
        nowMs: now,
        tzOffsetMinutes: 540,
        filter: cardFilterToStatsFilter(state, places, filterCtx),
      }),
    );
    expect(stats.totals.cards).toBe(1);
    expect(stats.totals.reviews).toBe(4);
    // The Stats screen's deck + category filter goes through the same core function as MCP.
    for (const screenFilter of [
      { deckIds: [koDeck], categories: { mode: 'any', tags: ['daily'] } },
      { deckIds: [koDeck] },
      {},
    ]) {
      expect(call('get_stats', { tzOffsetMinutes: 540, filter: screenFilter })['stats']).toEqual(
        computeFilteredCollectionStats(state, screenFilter, { nowMs: now, tzOffsetMinutes: 540 }),
      );
    }
    const scoped = call('get_stats', {
      tzOffsetMinutes: 540,
      deckIds: [jaDeck],
      filter: { deckIds: [koDeck] },
    })['stats'] as CollectionStats;
    expect(scoped.totals.cards).toBe(0);
  });
});
