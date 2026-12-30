#!/usr/bin/env node
/**
 * Builds the curated onboarding starter decks (Phase 14 Stream D) from the pinned open data that
 * `scripts/fetch-starter-sources.mjs` put in the gitignored cache. Offline and deterministic: no
 * network, no Date, no randomness, code-unit/numeric ordering only, pinned sha256 inputs, and the
 * output is formatted with the repo's own (lockfile-pinned) Prettier, so a rebuild is
 * byte-identical.
 *
 * Usage:
 *   node scripts/build-starter-decks.mjs [--dir <cache-dir>] [--check]
 *
 * Writes packages/core/src/starters/generated/{catalog,ko-core,zh-common,legacy-glosses,legacy-tags,ko-sounds}.ts.
 * `--check` writes nothing and exits 1 if the committed files differ from a fresh build.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as prettier from 'prettier';
import {
  buildKoreanNotes,
  buildMandarinNotes,
  canonicalLexemeJson,
  checkOverridesUsed,
  glossesBeforeOverrides,
  normalizeLexeme,
  parseNiklList,
  parseSimplifiedVariants,
  parseUnihanReadings,
  renderCatalogModule,
  renderDeckModule,
  renderKoreanSoundsModule,
  renderLegacyGlossesModule,
  renderLegacyTagsModule,
  validateNotes,
} from './starters/lib.mjs';
import { checkedSounds } from './starters/romanization.mjs';
import { applyKoreanTags, KO_TAG_RENAMES } from './starters/tags.mjs';
import {
  NIKL_VOCAB,
  STARTER_DECKS_VERSION,
  STARTER_IMAGES,
  UNIHAN,
  WIKIDATA,
} from './starters/sources.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');
export const GENERATED_DIR = join(REPO_ROOT, 'packages', 'core', 'src', 'starters', 'generated');

/**
 * The app's own wording for glosses the review in docs/starter-gloss-review.md found vague, wrong
 * or encyclopedic: `{ [deckSlug]: { [noteKey]: { word, upstream, meaning } } }` (see
 * `glossOverride` in scripts/starters/lib.mjs). Not third-party data: no licence applies.
 */
export const GLOSS_OVERRIDES_FILE = join(REPO_ROOT, 'content', 'starters', 'gloss-overrides.json');

/**
 * Each Korean word's sound in English letters: `{ [noteKey]: { word, sound, exception? } }` (see
 * `checkedSounds` in scripts/starters/romanization.mjs). The app's own data: no licence applies.
 */
export const KO_ROMANIZATION_FILE = join(REPO_ROOT, 'content', 'starters', 'ko-romanization.json');

/**
 * Each Korean word's topic: `{ [noteKey]: { word, topic } }` (see `applyKoreanTags` in
 * scripts/starters/tags.mjs). The app's own data: no licence applies.
 */
export const KO_TOPICS_FILE = join(REPO_ROOT, 'content', 'starters', 'ko-topics.json');

const KO_SLUG = 'starter-ko-core';
const ZH_SLUG = 'starter-zh-common';

/** Deck size: small enough to finish in a few weeks at 20 new cards a day (an owner question). */
export const STARTER_DECK_SIZE = 150;

const sha256Hex = (data) => createHash('sha256').update(data).digest('hex');

const KOGL_ATTRIBUTION_KO =
  "이 덱은 국립국어원에서 2003년 작성하여 공공누리 제1유형으로 개방한 '한국어 학습용 어휘 목록'을 이용하였으며, 해당 저작물은 국립국어원 누리집(https://www.korean.go.kr)에서 무료로 내려받을 수 있습니다.";

const NIKL_SOURCE = {
  name: 'NIKL Korean learning vocabulary list (한국어 학습용 어휘 목록, 2003)',
  licence: 'KOGL Type 1 (공공누리 제1유형)',
  licenceUrl: 'https://www.kogl.or.kr/info/licenseType1.do',
  sourceUrl: NIKL_VOCAB.pageUrl,
  attribution: `National Institute of Korean Language (국립국어원), 한국어 학습용 어휘 목록 (2003), KOGL Type 1. ${KOGL_ATTRIBUTION_KO}`,
  changes:
    'Level-A (초급) entries kept in the list’s frequency-rank order; homograph numbers dropped; a word listed under two parts of speech with the same meaning is one note.',
};

const WIKIDATA_SOURCE = {
  name: 'Wikidata lexemes (Korean, English glosses)',
  licence: 'CC0 1.0',
  licenceUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
  sourceUrl: 'https://www.wikidata.org/wiki/Wikidata:Lexicographical_data',
  attribution: 'English meanings from Wikidata lexemes (CC0 1.0), one pinned revision each.',
  changes:
    'Up to three English glosses per word, matched by spelling, part of speech and Hanja. Glosses that read as definitions, grammar labels or the wrong sense are replaced with the app’s own wording.',
};

/** The photo credits (CC0 needs none; credited anyway, like the Wikidata glosses). */
export function commonsPhotoSource(images) {
  return {
    name: 'Wikimedia Commons photos',
    licence: 'CC0 1.0',
    licenceUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    sourceUrl: 'https://commons.wikimedia.org/',
    attribution: `Photos from Wikimedia Commons, each dedicated to the public domain (CC0 1.0) by its author: ${images
      .map((img) => `“${img.title}” by ${img.author}`)
      .join('; ')}.`,
    changes: 'The 330 px thumbnail Wikimedia Commons serves for each photo, unchanged.',
  };
}

const UNIHAN_SOURCE = {
  name: `Unicode Unihan database ${UNIHAN.version}`,
  licence: 'Unicode License v3',
  licenceUrl: 'https://www.unicode.org/license.txt',
  sourceUrl: 'https://www.unicode.org/charts/unihan.html',
  attribution: `Copyright © 1991-2026 Unicode, Inc. Unihan ${UNIHAN.version} (kHanyuPinlu, kMandarin, kDefinition, kSimplifiedVariant), used under the Unicode License v3.`,
  changes:
    'The most frequent simplified characters by their own kHanyuPinlu counts, with kMandarin pinyin (a toned reading before a neutral-tone particle one) and kDefinition without Cantonese-only senses. Definitions that lead with a classical or rare sense are replaced with the app’s own wording.',
};

/**
 * Deck descriptions end with a short credit line. The licences are satisfied at deck level (here,
 * in the catalog `sources`, in About & Open Data Licenses and in THIRD-PARTY-NOTICES.txt), so no
 * card carries a credit in a field it reveals.
 */
const KO_DESCRIPTION =
  'Beginner (level A) Korean words from the NIKL learning vocabulary list, most frequent first, with Hanja for Sino-Korean words and English meanings from Wikidata. Credits: word list by the National Institute of Korean Language (국립국어원), 한국어 학습용 어휘 목록 (2003), KOGL Type 1; English meanings from Wikidata lexemes (CC0), some reworded by this app; photos on a few cards from Wikimedia Commons (CC0).';

const ZH_DESCRIPTION = `The most frequent characters of modern Mandarin, with pinyin and English definitions from the Unicode Unihan database. Credits: Unicode Unihan ${UNIHAN.version}, © Unicode, Inc., Unicode License v3; some meanings reworded by this app.`;

function readCached(dir, rel, sha256) {
  const path = join(dir, rel);
  if (!existsSync(path)) {
    throw new Error(`${path} is missing: run node scripts/fetch-starter-sources.mjs first`);
  }
  const buf = readFileSync(path);
  if (sha256 && sha256Hex(buf) !== sha256) throw new Error(`${path}: sha256 mismatch`);
  return buf;
}

function loadLexemes(dir) {
  const lock = JSON.parse(readFileSync(join(REPO_ROOT, WIKIDATA.lockFile), 'utf8'));
  return lock.lexemes.map((pin) => {
    const raw = readCached(dir, join('wikidata', `${pin.id}-r${pin.revision}.json`));
    const lexeme = normalizeLexeme(JSON.parse(raw.toString('utf8')), pin.id);
    if (sha256Hex(canonicalLexemeJson(lexeme)) !== pin.sha256) {
      throw new Error(`${pin.id}@${pin.revision}: normalized record does not match the lock file`);
    }
    return lexeme;
  });
}

/** Deck content hash: sha256 of the canonical JSON of its notes. */
function contentHash(notes) {
  return sha256Hex(JSON.stringify(notes));
}

/**
 * Puts each pinned photo in its note's `image` field (`media:<sha256>`) and returns the media the
 * deck module embeds, sorted by hash. Fails when a photo's bytes differ from its pin or its note
 * is not in the deck.
 */
export function attachStarterImages(notes, images) {
  const byKey = new Map(notes.map((n) => [n.key, n]));
  const media = images.map((img) => {
    const note = byKey.get(img.noteKey);
    if (note === undefined) throw new Error(`starter image for ${img.noteKey}: no such note`);
    if (sha256Hex(img.bytes) !== img.sha256) throw new Error(`${img.file}: sha256 mismatch`);
    note.fields.image = `media:${img.sha256}`;
    return {
      hash: img.sha256,
      ext: 'jpg',
      mime: 'image/jpeg',
      size: img.bytes.length,
      base64: Buffer.from(img.bytes).toString('base64'),
    };
  });
  return media.sort((a, b) => (a.hash < b.hash ? -1 : 1));
}

/** Builds both starter decks from parsed inputs (no I/O). */
export function buildStarterDecks({
  niklText,
  unihanReadingsText,
  unihanVariantsText,
  lexemes,
  size = STARTER_DECK_SIZE,
  glossOverrides = {},
  images = [],
  romanization,
  topics,
}) {
  const unknown = Object.keys(glossOverrides).filter((s) => s !== KO_SLUG && s !== ZH_SLUG);
  if (unknown.length > 0)
    throw new Error(`gloss overrides for unknown decks: ${unknown.join(', ')}`);
  const koOverrides = glossOverrides[KO_SLUG] ?? {};
  const zhOverrides = glossOverrides[ZH_SLUG] ?? {};
  const koNotes = buildKoreanNotes({
    niklRows: parseNiklList(niklText),
    lexemes,
    size,
    overrides: koOverrides,
  });
  checkOverridesUsed(koOverrides, koNotes, KO_SLUG);
  const koMedia = attachStarterImages(koNotes, images);
  // Beside the notes, not in them, so the deck's release and every seeded copy stay as they are.
  // Before the tags: the sounds read the NIKL part of speech.
  const sounds = romanization === undefined ? {} : checkedSounds(koNotes, romanization);
  const koLegacyTags =
    topics === undefined
      ? undefined
      : {
          renames: Object.fromEntries(KO_TAG_RENAMES),
          notes: applyKoreanTags(koNotes, topics),
        };
  validateNotes(koNotes, 'word');
  const zhNotes = buildMandarinNotes({
    readings: parseUnihanReadings(unihanReadingsText),
    simplifiedVariants: parseSimplifiedVariants(unihanVariantsText),
    unihanVersion: UNIHAN.version,
    size,
    overrides: zhOverrides,
  });
  checkOverridesUsed(zhOverrides, zhNotes, ZH_SLUG);
  validateNotes(zhNotes, 'word');
  return [
    {
      file: 'ko-core.ts',
      info: {
        slug: KO_SLUG,
        name: 'Korean Starter: Beginner Words',
        language: 'ko',
        noteTypeId: 'preset:vocab-ko',
        noteCount: koNotes.length,
        version: STARTER_DECKS_VERSION,
        contentHash: contentHash(koNotes),
        description: KO_DESCRIPTION,
        sources: [
          NIKL_SOURCE,
          WIKIDATA_SOURCE,
          ...(images.length > 0 ? [commonsPhotoSource(images)] : []),
        ],
      },
      notes: koNotes,
      media: koMedia,
      legacyGlosses: glossesBeforeOverrides(koNotes, koOverrides),
      legacyTags: koLegacyTags,
      sounds,
    },
    {
      file: 'zh-common.ts',
      info: {
        slug: ZH_SLUG,
        name: 'Mandarin Basics: Common Characters',
        language: 'zh-Hans',
        noteTypeId: 'preset:vocab-zh',
        noteCount: zhNotes.length,
        version: STARTER_DECKS_VERSION,
        contentHash: contentHash(zhNotes),
        description: ZH_DESCRIPTION,
        sources: [UNIHAN_SOURCE],
      },
      notes: zhNotes,
      legacyGlosses: glossesBeforeOverrides(zhNotes, zhOverrides),
    },
  ];
}

/** Renders and Prettier-formats every generated module: `{ fileName: source }`. */
export async function renderStarterModules(decks) {
  const config = (await prettier.resolveConfig(join(GENERATED_DIR, 'catalog.ts'))) ?? {};
  const format = (source) => prettier.format(source, { ...config, parser: 'typescript' });
  const out = new Map();
  out.set(
    'catalog.ts',
    await format(
      renderCatalogModule(decks.map((d) => ({ ...d.info, module: d.file.replace('.ts', '') }))),
    ),
  );
  const deckModules = await Promise.all(
    decks.map((deck) =>
      format(
        renderDeckModule({ slug: deck.info.slug, notes: deck.notes, media: deck.media ?? [] }),
      ),
    ),
  );
  decks.forEach((deck, i) => out.set(deck.file, deckModules[i]));
  out.set(
    'legacy-glosses.ts',
    await format(
      renderLegacyGlossesModule(
        Object.fromEntries(decks.map((d) => [d.info.slug, d.legacyGlosses ?? {}])),
      ),
    ),
  );
  out.set(
    'legacy-tags.ts',
    await format(
      renderLegacyTagsModule(
        Object.fromEntries(
          decks.filter((d) => d.legacyTags !== undefined).map((d) => [d.info.slug, d.legacyTags]),
        ),
      ),
    ),
  );
  const { sounds = {} } = decks.find((d) => d.info.slug === KO_SLUG) ?? {};
  out.set('ko-sounds.ts', await format(renderKoreanSoundsModule(sounds)));
  return out;
}

/** Reads the cache and builds every module. */
export async function buildFromCache(dir) {
  const niklText = new TextDecoder(NIKL_VOCAB.encoding).decode(
    readCached(dir, join('raw', NIKL_VOCAB.file), NIKL_VOCAB.sha256),
  );
  readCached(dir, join('raw', UNIHAN.file), UNIHAN.sha256);
  const unihanReadingsText = readCached(dir, join('unihan', UNIHAN.readingsFile)).toString('utf8');
  const unihanVariantsText = readCached(dir, join('unihan', UNIHAN.variantsFile)).toString('utf8');
  const decks = buildStarterDecks({
    niklText,
    unihanReadingsText,
    unihanVariantsText,
    lexemes: loadLexemes(dir),
    glossOverrides: JSON.parse(readFileSync(GLOSS_OVERRIDES_FILE, 'utf8')),
    romanization: JSON.parse(readFileSync(KO_ROMANIZATION_FILE, 'utf8')),
    topics: JSON.parse(readFileSync(KO_TOPICS_FILE, 'utf8')),
    images: STARTER_IMAGES.map((img) => ({
      ...img,
      bytes: readFileSync(join(REPO_ROOT, img.file)),
    })),
  });
  return renderStarterModules(decks);
}

export const DEFAULT_CACHE_DIR = join(REPO_ROOT, '.cache', 'starter-sources');

async function main() {
  const argv = process.argv.slice(2);
  const dirFlag = argv.indexOf('--dir');
  const dir = dirFlag >= 0 ? resolve(argv[dirFlag + 1]) : DEFAULT_CACHE_DIR;
  const modules = await buildFromCache(dir);
  if (!argv.includes('--check')) mkdirSync(GENERATED_DIR, { recursive: true });
  let stale = 0;
  for (const [name, source] of modules) {
    const path = join(GENERATED_DIR, name);
    const current = existsSync(path) ? readFileSync(path, 'utf8') : undefined;
    if (current === source) continue;
    stale++;
    if (argv.includes('--check')) console.error(`✗ ${name} differs from a fresh build`);
    else writeFileSync(path, source, 'utf8');
  }
  if (argv.includes('--check') && stale > 0) process.exit(1);
  console.log(
    `✓ starter decks ${argv.includes('--check') ? 'checked' : 'built'} (${stale} changed)`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
