/**
 * Pinned open-data sources for the curated onboarding starter decks (Phase 14 Stream D).
 *
 * Every source below passed the licence gate for commercial redistribution in a paid app (see the
 * licence notes per source and apps/web/public/THIRD-PARTY-NOTICES.txt). Share-alike,
 * non-commercial, no-derivatives and unclear sources are deliberately NOT used: see the
 * rejected-source table in content/starters/README.md (JMdict/EDICT, KANJIDIC2, CC-CEDICT,
 * KRDict, Wiktionary, the tanos JLPT lists, HSK lists).
 *
 * `scripts/fetch-starter-sources.mjs` downloads these into the gitignored cache and checks the
 * pinned sha256; `scripts/build-starter-decks.mjs` reads only that cache (no network).
 */

/** Bump when the generated decks change in a way users should see as a new deck version. */
export const STARTER_DECKS_VERSION = '1.3.0';

/**
 * Photos on a few Korean starter cards (1.3.0), so a new user sees how a card with an image looks.
 * Each is a Wikimedia Commons file dedicated to the public domain under CC0 1.0 by its author
 * ("own work", `{{self|cc-zero}}` on the file page, checked 2026-12-06). The committed file is
 * the exact 330 px thumbnail Commons serves at `thumbUrl` (no further processing), pinned by
 * sha256; `originalSha1` is the full-size upload's sha1 as the Commons API reports it. The build
 * reads only the committed file (no network) and fails when its sha256 differs.
 */
export const STARTER_IMAGES = [
  {
    noteKey: 'nikl:고양이:noun',
    file: 'content/starters/media/cat.jpg',
    sha256: '1cc69385d8b40ae2ffc6054ef9a3f01a9593a7c58a8b7ffe4de858a1aaf03fc5',
    title: 'Cat at Market Market 20190605.jpg',
    author: 'Ian Lopez (Ianlopez1115)',
    pageUrl: 'https://commons.wikimedia.org/wiki/File:Cat_at_Market_Market_20190605.jpg',
    thumbUrl:
      'https://upload.wikimedia.org/wikipedia/commons/thumb/4/42/Cat_at_Market_Market_20190605.jpg/330px-Cat_at_Market_Market_20190605.jpg',
    originalSha1: '6b4dd9ad5f06e5fafc69078cee5646fc1f4f5ec3',
  },
  {
    noteKey: 'nikl:개03:noun',
    file: 'content/starters/media/dog.jpg',
    sha256: 'acd7b2e25ddbf66e74de37e514a51306e573d79c83016b87cb0967e1fc0d25e0',
    title: 'Dog in Chacachacare.jpg',
    author: 'Wilfredo Rodríguez (Wilfredor)',
    pageUrl: 'https://commons.wikimedia.org/wiki/File:Dog_in_Chacachacare.jpg',
    thumbUrl:
      'https://upload.wikimedia.org/wikipedia/commons/thumb/2/2b/Dog_in_Chacachacare.jpg/330px-Dog_in_Chacachacare.jpg',
    originalSha1: 'aadb249b8d08f0318f1755141f14c888d9a444c7',
  },
  {
    noteKey: 'nikl:바나나:noun',
    file: 'content/starters/media/banana.jpg',
    sha256: '203844637fe083d32e00b81a39e7d0887fe1f30f5c18d706f6f306f07fff7cec',
    title: 'Bunch of bananas on sale.jpg',
    author: 'Wilfredo Rodríguez (Wilfredor)',
    pageUrl: 'https://commons.wikimedia.org/wiki/File:Bunch_of_bananas_on_sale.jpg',
    thumbUrl:
      'https://upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Bunch_of_bananas_on_sale.jpg/330px-Bunch_of_bananas_on_sale.jpg',
    originalSha1: 'd3ca557eea1642ab60ee8e74c217a4b302990786',
  },
];

/** NIKL 한국어 학습용 어휘 목록 (2003), KOGL Type 1. CP949-encoded tab-separated text. */
export const NIKL_VOCAB = {
  key: 'nikl_vocab',
  file: 'nikl-learning-vocabulary-2003.txt',
  url: 'https://www.korean.go.kr/common/download.do?file_path=etcData&c_file_name=b73a8438-4713-4436-8481-ec26fd0dce2a_0.txt&o_file_name=%ED%95%9C%EA%B5%AD%EC%96%B4%20%ED%95%99%EC%8A%B5%EC%9A%A9%20%EC%96%B4%ED%9C%98%20%EB%AA%A9%EB%A1%9D.txt',
  pageUrl: 'https://www.korean.go.kr/front_eng/down/down_02V.do?etc_seq=70',
  encoding: 'euc-kr',
  sha256: '3b49681f05d6a7490c13da2a2847e433effdf65da409fd295792d6ee33685064',
};

/** Unicode Unihan database, pinned release (Unicode License v3). */
export const UNIHAN = {
  key: 'unihan',
  version: '17.0.0',
  file: 'Unihan-17.0.0.zip',
  url: 'https://www.unicode.org/Public/17.0.0/ucd/Unihan.zip',
  sha256: 'f7a48b2b545acfaa77b2d607ae28747404ce02baefee16396c5d2d7a8ef34b5e',
  readingsFile: 'Unihan_Readings.txt',
  variantsFile: 'Unihan_Variants.txt',
};

/** Unicode License v3 text, reproduced in THIRD-PARTY-NOTICES.txt. */
export const UNICODE_LICENSE = {
  key: 'unicode_license',
  file: 'unicode-license.txt',
  url: 'https://www.unicode.org/license.txt',
  sha256: 'e7a93b009565cfce55919a381437ac4db883e9da2126fa28b91d12732bc53d96',
};

/**
 * Wikidata lexemes (CC0 1.0). Each lexeme is pinned to one revision in the committed lock file,
 * with the sha256 of its normalized record, so a later edit on Wikidata never changes a rebuild.
 */
export const WIKIDATA = {
  key: 'wikidata_ko_lexemes',
  lockFile: 'content/starters/wikidata-ko-lexemes.lock.json',
  entityDataUrl: (id, revision) =>
    `https://www.wikidata.org/wiki/Special:EntityData/${id}.json?revision=${revision}`,
  sparqlUrl: 'https://query.wikidata.org/sparql',
  /** Wikidata item for the Korean language. */
  koreanLanguageItem: 'Q9176',
};

export const USER_AGENT = 'flashcards-starter-builder/1.0 (open-data deck compiler)';
