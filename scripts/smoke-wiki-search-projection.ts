/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  initWiki,
  createWikiFolder,
  createWikiDoc,
  getWikiDoc,
  moveWikiFolder,
  updateWikiDoc,
  deleteWikiDoc,
  rebuildWikiSearchIndex,
  retrySearchIndexQueue,
  stopBackgroundSearchProjectionDrains,
  searchWikiDocs,
  wikiStats
} = require('../src/wikiStore');
const { getWikiSearchDiagnostics, readActiveWikiSearchManifest, wikiSearchTableNames, closeWikiSearchDbs } = require('../src/wikiSearchStore');
const { setLocalEmbeddingRunner, clearLocalEmbeddingRunner } = require('../src/wikiVectorStore');
const { closeAllAppDbs } = require('../src/sqliteDb');
const { startSmokeEmbeddingServer } = require('./wiki-smoke-utils');

function assert(condition, message) {
  if (!condition) throw new Error(`SMOKE FAIL: Wiki search projection: ${message}`);
}

async function verifyEmbeddingModelSwitch() {
  const tempRoot = fs.realpathSync(os.tmpdir());
  const dataRoot = fs.mkdtempSync(path.join(tempRoot, 'wiki-embedding-migration-'));
  const previousModel = 'intfloat/multilingual-e5-small';
  const legacyServer = await startSmokeEmbeddingServer({ model: previousModel, dimensions: 384 });
  const legacy = {
    wiki: {
      ...legacyServer.config.wiki,
      databaseFile: 'wiki.sqlite', searchSyncMode: 'manual',
      embeddingDevice: 'cpu', embeddingDtype: 'q8', searchLexicalFirst: false
    }
  };
  const current = { wiki: { ...legacy.wiki, embeddingProvider: 'local_transformers', searchSyncMode: 'after_commit', searchLexicalFirst: true,
    embeddingModel: 'exp-models/dragonkue-KoEn-E5-Tiny-ONNX', embeddingBaseUrl: '' } };
  let embeddings = 0;
  const vector = Array.from({ length: 384 }, (_value, index) => Number(index === 0));
  setLocalEmbeddingRunner(async (texts) => {
    embeddings += texts.length;
    return texts.map(() => vector);
  });
  try {
    createWikiDoc(dataRoot, { layer: 'schema', path: 'schema.md', title: 'Schema', body_markdown: '# Schema' }, legacy);
    const doc = createWikiDoc(dataRoot, {
      path: 'wiki/migration.md', title: 'Migration marker', body_markdown: '# Migration marker\n\nThe vector migration marker belongs to this page.'
    }, legacy);
    const oldIndex = await rebuildWikiSearchIndex(dataRoot, {}, legacy);
    assert(oldIndex.ok && oldIndex.vectors > 0 && oldIndex.remaining === 0, 'legacy fixture should contain synced vectors');

    const initialized = initWiki(dataRoot, current);
    assert(initialized.searchPending === 0 && !wikiStats(dataRoot, current).searchState.requiresFullRebuild,
      'starting the app with a new embedding model must leave the existing generation in place');
    const query = { query: 'migration marker', debug: true };
    const during = await searchWikiDocs(dataRoot, query, current);
    assert(during.hits.some(row => row.id === doc.id), 'lexical search should find documents in an earlier generation');
    assert(during.debug.candidateCounts.ann === 0 && embeddings === 0, 'search must skip incompatible vectors');

    const manual = { wiki: { ...current.wiki, searchSyncMode: 'manual' } };
    const updated = await updateWikiDoc(dataRoot, doc.id, { summary: 'Updated search marker' }, manual);
    const drained = await retrySearchIndexQueue(dataRoot, {}, manual);
    assert(drained.ok && drained.remaining === 0 && drained.generation === oldIndex.generation,
      'incremental keyword updates should finish in the existing generation');
    const active = await readActiveWikiSearchManifest(dataRoot, current, { fresh: true });
    assert(active.vectors_table === oldIndex.manifest.vectors_table && embeddings === 0,
      'incremental sync must avoid embedding into the previous model table');
    const latest = await searchWikiDocs(dataRoot, { query: 'updated search marker', debug: true }, manual);
    assert(latest.hits.some(row => row.id === doc.id && row.revision === updated.revision), 'updated content should remain searchable');

    const stale = { wiki: { ...current.wiki, embeddingModel: previousModel, embeddingDimensions: 999 } };
    assert(wikiSearchTableNames(2, stale).vectors === wikiSearchTableNames(2, current).vectors,
      'an old model setting should use the effective model identity and dimensions');
  } finally {
    await stopBackgroundSearchProjectionDrains(dataRoot, current);
    clearLocalEmbeddingRunner();
    await legacyServer.close();
    await closeWikiSearchDbs(dataRoot).catch(() => {});
    closeAllAppDbs();
    const relative = path.relative(tempRoot, fs.realpathSync(dataRoot));
    assert(/^wiki-embedding-migration-[^/\\]+$/.test(relative), 'migration fixture cleanup path');
    try { fs.rmSync(dataRoot, { recursive: true, force: true }); } catch { /* native handles may still be closing */ }
  }
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-search-projection-'));
  const config = {
    wiki: {
      databaseFile: 'wiki.sqlite',
      searchSyncMode: 'manual',
      semanticSearchEnabled: false,
      annEnabled: false,
      embeddingProvider: 'disabled'
    }
  };
  try {
    initWiki(dataRoot, config);
    const first = createWikiDoc(dataRoot, {
      path: 'wiki/hybrid.md',
      title: 'Hybrid Retrieval Guide',
      summary: 'SQLite 검색 가이드',
      body_markdown: '# Hybrid Retrieval\n\nalpha-bravo projection needle\n\n## Details\n\nrevision one',
      tags: ['search', 'lancedb']
    }, config);
    createWikiDoc(dataRoot, {
      path: 'wiki/other.md',
      title: 'Other Document',
      summary: 'filter fixture',
      body_markdown: '# Other\n\nprojection needle',
      tags: ['other']
    }, config);
    createWikiFolder(dataRoot, { layer: 'wiki', path: 'wiki/archive', name: 'archive' }, config);
    const movable = createWikiDoc(dataRoot, {
      path: 'wiki/movable/path-only.md',
      title: 'Path-only Move',
      summary: 'folder move projection fixture',
      body_markdown: '# Path-only Move\n\nfolder-path-only-needle',
      tags: ['move']
    }, config);
    const rebuilt = await rebuildWikiSearchIndex(dataRoot, { batchSize: 8 }, config);
    assert(rebuilt.ok && rebuilt.verification?.ok, 'verified shadow rebuild failed');
    assert(rebuilt.chunks > 0 && rebuilt.generation === 1, 'generation rows were not projected');

    const initial = await searchWikiDocs(dataRoot, {
      query: 'alpha-bravo projection',
      semantic: false,
      tagsAll: ['search', 'lancedb'],
      debug: true
    }, config);
    assert(initial.debug?.backend === 'sqlite_hybrid', 'search did not use LanceDB backend');
    assert(initial.hits[0]?.path === 'wiki/hybrid.md', `BM25/filter result missing: ${JSON.stringify(initial.debug)}`);
    assert(initial.hits[0]?.matched_chunks?.length > 0, 'matched chunks missing');
    assert(String(initial.hits[0]?.retrieval_text || '').includes('alpha-bravo'), 'retrieval text missing');
    assert(Number(initial.debug?.timings?.hydrate_ms || 0) === 0, 'SQLite hydration must be zero');

    moveWikiFolder(dataRoot, {
      layer: 'wiki',
      path: 'wiki/movable',
      targetParentPath: 'wiki/archive'
    }, config);
    const moved = getWikiDoc(dataRoot, movable.id, config);
    assert(moved.path === 'wiki/archive/movable/path-only.md', 'folder move did not update SQLite path');
    assert(Number(moved.revision) === Number(movable.revision), 'folder move changed document revision');
    const moveDrain = await retrySearchIndexQueue(dataRoot, { limit: 100 }, config);
    assert(moveDrain.ok && moveDrain.remaining === 0, 'folder move projection drain failed');
    const movedRows = await searchWikiDocs(dataRoot, { query: 'folder-path-only-needle', semantic: false }, config);
    assert(movedRows.some((row) => row.id === movable.id && row.path === moved.path), 'LanceDB did not expose the moved path');
    assert(!movedRows.some((row) => row.id === movable.id && row.path === movable.path), 'LanceDB retained the old moved path');

    updateWikiDoc(dataRoot, first.id, {
      body_markdown: '# Hybrid Retrieval\n\ncharlie-delta replacement needle',
      summary: 'revision two'
    }, config);
    assert(wikiStats(dataRoot, config).searchPending > 0, 'update was not queued');
    const drained = await retrySearchIndexQueue(dataRoot, { limit: 100 }, config);
    assert(drained.ok && drained.remaining === 0, 'incremental projection drain failed');
    const oldRows = await searchWikiDocs(dataRoot, { query: 'alpha-bravo', semantic: false }, config);
    const newRows = await searchWikiDocs(dataRoot, { query: 'charlie-delta', semantic: false }, config);
    assert(!oldRows.some((row) => row.id === first.id), `old revision remained searchable: ${JSON.stringify(oldRows)}`);
    assert(newRows.some((row) => row.id === first.id && row.revision === 2), 'new revision missing');

    deleteWikiDoc(dataRoot, first.id, config);
    await retrySearchIndexQueue(dataRoot, { limit: 100 }, config);
    const deletedRows = await searchWikiDocs(dataRoot, { query: 'charlie-delta', semantic: false }, config);
    assert(!deletedRows.some((row) => row.id === first.id), 'deleted head remained visible');
    const diagnostics = await getWikiSearchDiagnostics(dataRoot, config);
    assert(diagnostics.ready, `diagnostics not ready: ${diagnostics.reason}`);
    await verifyEmbeddingModelSwitch();
    console.log(JSON.stringify({ ok: true, generation: diagnostics.generation, tables: diagnostics.tables }));
  } finally {
    await closeWikiSearchDbs(dataRoot).catch(() => {});
    closeAllAppDbs();
    try {
      fs.rmSync(dataRoot, { recursive: true, force: true });
    } catch {
      // Native handles can release just after process shutdown on Windows.
    }
  }
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
