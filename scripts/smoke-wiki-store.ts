/* eslint-disable no-console */
const {
  initWiki,
  wikiDbPath,
  listWikiDocs,
  createWikiDoc,
  updateWikiDoc,
  moveWikiDoc,
  listWikiFolders,
  createWikiFolder,
  renameWikiFolder,
  deleteWikiFolder,
  addRawSource,
  getWikiDoc,
  wikiStats,
  slugify
} = require('../src/wikiStore');
const { closeAppDb } = require('../src/sqliteDb');
const { assert, tempDataRoot } = require('./wiki-smoke-utils');

function assertLegacyIndexCleanup() {
  const legacyRoot = tempDataRoot('local-rag-wiki-store-legacy-index');
  initWiki(legacyRoot);
  createWikiDoc(legacyRoot, {
    layer: 'system',
    type: 'index',
    path: 'index.md',
    title: 'Index',
    summary: 'Legacy catalog',
    bodyMarkdown: '# Index\n\n- [[wiki/concepts/legacy.md]]'
  });
  assert(getWikiDoc(legacyRoot, 'index.md'), 'legacy setup should contain index catalog before cleanup');
  closeAppDb(legacyRoot);
  delete require.cache[require.resolve('../src/wikiStore')];
  const freshWikiStore = require('../src/wikiStore');
  freshWikiStore.initWiki(legacyRoot);
  assert(!freshWikiStore.getWikiDoc(legacyRoot, 'index.md'), 'wiki init should remove legacy index catalog');
}

function main() {
  const dataRoot = tempDataRoot('local-rag-wiki-store');
  const init = initWiki(dataRoot);
  assert(init.ok, 'wiki init should succeed');
  const Database = require('better-sqlite3');
  const db = new Database(wikiDbPath(dataRoot));
  const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'view')").all().map((row) => row.name));
  const ftsColumns = db.prepare('PRAGMA table_info(wiki_docs_fts)').all().map((row) => row.name);
  db.close();
  [
    'wiki_docs',
    'wiki_docs_fts',
    'wiki_docs_trigram_fts',
    'wiki_links',
    'wiki_claims',
    'wiki_evidence',
    'wiki_source_links',
    'wiki_assets',
    'wiki_events',
    'wiki_revisions',
    'wiki_folders',
    'vector_sync_queue'
  ].forEach((name) => assert(tables.has(name), `missing table ${name}`));
  assert(ftsColumns.includes('body_markdown'), 'wiki FTS should index body_markdown');
  ['wiki_draft_sets', 'wiki_draft_changes'].forEach((name) => assert(!tables.has(name), `removed table should not exist: ${name}`));
  assert(!tables.has('wiki_lint_findings'), 'removed table should not exist: wiki_lint_findings');
  ['doc_chunks', 'doc_parents', 'parents'].forEach((name) => assert(!tables.has(name), `chunk table should not exist: ${name}`));

  const docs = listWikiDocs(dataRoot, { limit: 100 });
  const paths = new Set(docs.map((row) => row.path));
  assert(paths.has('schema.md'), 'schema seed missing');
  assert(paths.has('log.md'), 'log seed missing');
  assert(!paths.has('wiki/overview.md'), 'overview seed should be removed');
  assert(!paths.has('index.md'), 'index catalog seed should be removed');
  assert(slugify('한글 테스트', 'fallback') === '한글-테스트', 'slugify should preserve Hangul syllables');
  assert(slugify('Café 한글', 'fallback') === 'cafe-한글', 'slugify should preserve Hangul and strip Latin accents');

  assertLegacyIndexCleanup();

  const page = createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/concepts/evidence.md',
    title: 'Evidence',
    summary: 'Claim and evidence model',
    bodyMarkdown: [
      '# Evidence',
      '',
      '- [claim:claim-001] Stable evidence rows are required.',
      '- [evidence:ev-001] supports claim-001: [[schema.md]], locator="schema", quote_offset=0, quote_length=20.'
    ].join('\n'),
    tags: ['schema', 'evidence']
  });
  assert(page.path === 'wiki/concepts/evidence.md', 'created wiki page path mismatch');
  assert(!getWikiDoc(dataRoot, 'index.md'), 'creating wiki pages should not recreate index catalog');

  const koreanAutoPath = createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    title: '한글 자동 경로',
    bodyMarkdown: '# 한글 자동 경로\n'
  });
  assert(koreanAutoPath.path === 'wiki/concepts/한글-자동-경로.md', 'generated wiki path should preserve Hangul title');

  const loaded = getWikiDoc(dataRoot, 'wiki/concepts/evidence.md');
  assert(loaded.claims.length === 1, 'claim extraction failed');
  assert(loaded.evidence.length === 1, 'evidence extraction failed');
  assert(loaded.evidence[0].evidence_id === 'ev-001', 'evidence_id should be separated');
  assert(Number(loaded.evidence[0].quote_offset) === 0, 'quote_offset should be stored');

  let invalidPathOk = false;
  try {
    createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: '../escape.md',
      title: 'Escape',
      bodyMarkdown: '# Escape\n'
    });
  } catch (err) {
    invalidPathOk = String(err.message || '').includes('invalid_wiki_path');
  }
  assert(invalidPathOk, 'wiki paths should reject traversal');

  const splitRequired = createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/concepts/too-large.md',
    title: 'Too Large',
    bodyMarkdown: `${'# Too Large\n\n'}${'x'.repeat(100)}`
  }, { maxWikiPageChars: 32 });
  assert(splitRequired.status === 'split_required', 'large wiki page should request split approval');

  const raw = addRawSource(dataRoot, {
    title: 'Immutable Raw',
    path: 'raw/imports/immutable-raw.md',
    bodyMarkdown: '# Immutable Raw\n\nRaw source text.\n'
  });
  createWikiFolder(dataRoot, { layer: 'raw', path: 'raw/archive', name: 'archive' });
  const movedRaw = moveWikiDoc(dataRoot, raw.path, {
    newPath: 'raw/archive/immutable-raw.md',
    title: raw.title,
    type: 'source'
  });
  assert(movedRaw.path === 'raw/archive/immutable-raw.md', 'raw source should move between folders');
  createWikiFolder(dataRoot, { layer: 'wiki', path: 'wiki/projects', name: 'projects' });
  const renamedFolder = renameWikiFolder(dataRoot, { layer: 'wiki', path: 'wiki/projects', newPath: 'wiki/domains', name: 'domains' });
  assert(renamedFolder.path === 'wiki/domains', 'wiki folder should rename');
  createWikiFolder(dataRoot, { layer: 'wiki', path: 'wiki/delete-me/nested', name: 'nested' });
  createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/delete-me/nested/child.md',
    title: 'Delete Child',
    bodyMarkdown: '# Delete Child\n'
  });
  const deletedFolder = deleteWikiFolder(dataRoot, { layer: 'wiki', path: 'wiki/delete-me' });
  assert(deletedFolder.deletedDocs === 1, 'folder delete should cascade to descendant docs');
  assert(!listWikiDocs(dataRoot, { layer: 'wiki', limit: 100 }).some((row) => row.path === 'wiki/delete-me/nested/child.md'), 'folder delete should remove descendant docs');
  assert(!listWikiFolders(dataRoot, { layer: 'wiki' }).some((row) => String(row.path || '').startsWith('wiki/delete-me')), 'folder delete should remove descendant folder rows');
  const emptyFolder = createWikiFolder(dataRoot, { layer: 'wiki', path: 'wiki/empty', name: 'empty' });
  deleteWikiFolder(dataRoot, { layer: 'wiki', path: emptyFolder.path });
  assert(!listWikiFolders(dataRoot, { layer: 'wiki' }).some((row) => row.path === 'wiki/empty' && row.persisted), 'empty folder should delete');
  createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'source_summary',
    path: 'wiki/sources/immutable-raw.md',
    title: 'Immutable Raw Wiki',
    summary: 'Wiki page linked to a raw source',
    bodyMarkdown: '# Immutable Raw Wiki\n\nRaw source text.',
    sourcePath: movedRaw.path,
    sourceRevision: movedRaw.source_revision,
    sourceHash: movedRaw.content_hash
  });
  const rawRows = listWikiDocs(dataRoot, { layer: 'raw', limit: 10 });
  const linkedRaw = rawRows.find((row) => row.path === movedRaw.path);
  assert(Number(linkedRaw?.wiki_link_count || 0) === 1, 'raw source should expose linked wiki count');
  assert(linkedRaw.linked_wiki_paths.includes('wiki/sources/immutable-raw.md'), 'raw source should expose linked wiki path');
  let immutableOk = false;
  try {
    updateWikiDoc(dataRoot, movedRaw.path, { bodyMarkdown: '# Mutated Raw\n' });
  } catch (err) {
    immutableOk = String(err.message || '').includes('raw_source_immutable');
  }
  assert(immutableOk, 'raw source direct update should be rejected');

  const stats = wikiStats(dataRoot);
  assert(stats.byLayer.some((row) => row.layer === 'wiki'), 'wiki stats byLayer missing');
  console.log(JSON.stringify({ ok: true, docs: docs.length + 1 }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
