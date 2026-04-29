/* eslint-disable no-console */
const {
  initWiki,
  wikiDbPath,
  listWikiDocs,
  createWikiDoc,
  updateWikiDoc,
  addRawSource,
  getWikiDoc,
  wikiStats
} = require('../src/wikiStore');
const { assert, tempDataRoot } = require('./wiki-smoke-utils');

function main() {
  const dataRoot = tempDataRoot('local-rag-wiki-store');
  const init = initWiki(dataRoot);
  assert(init.ok, 'wiki init should succeed');
  const Database = require('better-sqlite3');
  const db = new Database(wikiDbPath(dataRoot));
  const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'view')").all().map((row) => row.name));
  db.close();
  [
    'wiki_docs',
    'wiki_docs_fts',
    'wiki_links',
    'wiki_claims',
    'wiki_evidence',
    'wiki_assets',
    'wiki_events',
    'wiki_revisions',
    'wiki_draft_sets',
    'wiki_draft_changes',
    'wiki_lint_findings',
    'vector_sync_queue'
  ].forEach((name) => assert(tables.has(name), `missing table ${name}`));
  ['doc_chunks', 'doc_parents', 'parents'].forEach((name) => assert(!tables.has(name), `chunk table should not exist: ${name}`));

  const docs = listWikiDocs(dataRoot, { limit: 100 });
  const paths = new Set(docs.map((row) => row.path));
  assert(paths.has('schema.md'), 'schema seed missing');
  assert(paths.has('log.md'), 'log seed missing');
  assert(paths.has('wiki/overview.md'), 'overview seed missing');
  assert(paths.has('index.md'), 'index seed missing');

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
    path: 'raw/immutable-raw.md',
    bodyMarkdown: '# Immutable Raw\n\nRaw source text.\n'
  });
  let immutableOk = false;
  try {
    updateWikiDoc(dataRoot, raw.path, { bodyMarkdown: '# Mutated Raw\n' });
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
