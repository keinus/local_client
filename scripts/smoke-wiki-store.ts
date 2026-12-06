/* eslint-disable no-console */
const {
  initWiki,
  wikiDbPath,
  listWikiDocs,
  createWikiDoc,
  updateWikiDoc,
  moveWikiDoc,
  listWikiFolders,
  listWikiTreeChildren,
  createWikiFolder,
  renameWikiFolder,
  deleteWikiFolder,
  addRawSource,
  getWikiDoc,
  wikiStats,
  slugify
} = require('../src/wikiStore');
const { getAppDb, closeAppDb } = require('../src/sqliteDb');
const { assert, tempDataRoot } = require('./wiki-smoke-utils');

function assertWikiIndexCoverage() {
  const root = tempDataRoot('wiki-header-coverage');
  const config = { wiki: { searchSyncMode: 'manual' } };
  const db = getAppDb(root, config);
  const doc = db.prepare(`INSERT INTO wiki_docs
    (id, path, layer, type, title, body_markdown, body_text, content_hash, freshness_status, created_at, updated_at)
    VALUES (?, ?, ?, 'concept', 'fixture', 'body', 'body', 'hash', ?, '', '')`);
  const state = db.prepare(`INSERT INTO wiki_search_doc_state
    (doc_id, target_generation, indexed_revision, indexed_hash, lexical_status, head_status, vector_status)
    VALUES (?, ?, ?, 'hash', 'synced', 'synced', ?)`);
  const queue = db.prepare(`INSERT INTO search_index_sync_queue
    (id, doc_id, target_layer, op, required_mask, created_at, updated_at) VALUES (?, ?, ?, ?, ?, '', '')`);
  db.transaction(() => {
    db.prepare('UPDATE wiki_search_state SET active_generation = 4 WHERE id = 1').run();
    for (const [id, layer, generation, revision, vector, freshness] of [
      ['ready', 'wiki', 4, 1, 'pending', 'current'],
      ['old-generation', 'wiki', 3, 1, 'synced', 'current'],
      ['old-revision', 'wiki', 4, 0, 'synced', 'current'],
      ['needs-review', 'wiki', 4, 1, 'synced', 'needs_refresh'],
      ['original', 'raw', 4, 1, 'skipped', 'current'],
      ['system', 'system', 4, 1, 'skipped', 'current']
    ]) {
      doc.run(id, `${layer}/${id}.md`, layer, freshness);
      state.run(id, generation, revision, vector);
    }
    for (const [id, layer, op, mask] of [
      ['ready', 'wiki', 'upsert', 2], ['old-generation', 'wiki', 'upsert', 15],
      ['old-revision', 'wiki', 'upsert', 12], ['removed', 'wiki', 'delete', 8],
      ['original', 'raw', 'upsert', 13]
    ]) queue.run(id, id, layer, op, mask);
  })();
  try {
    const stats = wikiStats(root, config, { includeWikiCoverage: true });
    assert(stats.searchWikiSearchable === 1 && stats.searchWikiVectorSynced === 0 && stats.searchWikiVectorQueued === 1,
      `header must count searchable Wiki revisions and vector-only Wiki work separately: ${JSON.stringify(stats)}`);
    assert(stats.searchSearchable === 6 && stats.searchPending === 5, 'Admin must retain all-layer and all-operation totals');
    const relaxed = wikiStats(root, { wiki: { ...config.wiki, includeNeedsRefreshInRag: true } }, { includeWikiCoverage: true });
    assert(relaxed.searchWikiSearchable === 2 && relaxed.searchWikiVectorSynced === 1, 'Wiki coverage must use applied search freshness rules');
  } finally {
    closeAppDb(root, config);
  }
}

function assertDerivedIndexRepair() {
  const repairRoot = tempDataRoot('local-rag-wiki-store-index-repair');
  initWiki(repairRoot);
  closeAppDb(repairRoot);
  const Database = require('better-sqlite3');
  const db = new Database(wikiDbPath(repairRoot));
  db.prepare("UPDATE wiki_docs SET title = 'Index', summary = 'Legacy catalog', body_markdown = '# Index\\n\\n- [[wiki/concepts/legacy.md]]', body_text = 'Index legacy' WHERE path = 'index.md'").run();
  db.close();
  delete require.cache[require.resolve('../src/wikiStore')];
  const freshWikiStore = require('../src/wikiStore');
  freshWikiStore.initWiki(repairRoot);
  const rebuilt = freshWikiStore.getWikiDoc(repairRoot, 'index.md');
  assert(rebuilt?.layer === 'system' && rebuilt?.type === 'index', 'wiki init should retain a deterministic system index');
  assert(rebuilt.body_markdown.startsWith('# Wiki Index'), 'wiki init should rebuild legacy index content deterministically');
  assert(!rebuilt.body_markdown.includes('wiki/concepts/legacy.md'), 'wiki init should remove stale legacy index links');
}

function assertLargeWikiListSupportsKnowledgeTree() {
  const bulkRoot = tempDataRoot('local-rag-wiki-store-bulk-list');
  const bulkConfig = { wiki: { semanticSearchEnabled: false, embeddingProvider: 'disabled' } };
  initWiki(bulkRoot, bulkConfig);
  const bulkCount = 1205;
  closeAppDb(bulkRoot);
  const SeedDatabase = require('better-sqlite3');
  const seedDb = new SeedDatabase(wikiDbPath(bulkRoot, bulkConfig));
  const seedNow = new Date().toISOString();
  const insertSeed = seedDb.prepare(
    `INSERT INTO wiki_docs(
      id, layer, type, path, category, sort_order, title, source_uri, mime_type, output_format,
      body_markdown, body_text, summary, tags_json, tags_text, status, immutable, content_hash,
      source_revision, revision, created_at, updated_at
    ) VALUES (
      @id, 'wiki', 'concept', @path, 'bulk', 0, @title, '', 'text/markdown', 'markdown',
      @body, @bodyText, @summary, '[]', '', 'active', 0, @hash,
      1, 1, @now, @now
    )`
  );
  seedDb.transaction(() => {
    for (let index = 0; index < bulkCount; index += 1) {
      const body = `# Bulk Page ${index}\n\n${'x'.repeat(600)}\n`;
      insertSeed.run({
        id: `doc_bulk_${index}`,
        path: `wiki/bulk/page-${String(index).padStart(4, '0')}.md`,
        title: `Bulk Page ${index}`,
        body,
        bodyText: `Bulk Page ${index} ${'x'.repeat(600)}`,
        summary: `Bulk summary ${index}`,
        hash: `seed-hash-${index}`,
        now: seedNow
      });
    }
  })();
  seedDb.close();
  const rows = listWikiDocs(bulkRoot, {
    layer: 'wiki',
    status: 'active',
    limit: bulkCount,
    includeBody: false
  }, bulkConfig);
  assert(rows.length === bulkCount, `wiki list should return all ${bulkCount} requested rows, got ${rows.length}`);
  assert(rows.every((row) => !Object.prototype.hasOwnProperty.call(row, 'body_markdown')), 'metadata list should omit body_markdown');
  assert(rows.every((row) => !Object.prototype.hasOwnProperty.call(row, 'body_text')), 'metadata list should omit body_text');
  assert(rows.some((row) => row.path === 'wiki/bulk/page-0000.md'), 'large list should include early wiki paths beyond the old 1000-row cap');

  const Database = require('better-sqlite3');
  const db = new Database(wikiDbPath(bulkRoot, bulkConfig));
  const now = new Date().toISOString();
  const insert = db.prepare(
    `INSERT INTO wiki_docs(
      id, layer, type, path, category, sort_order, title, source_uri, mime_type, output_format,
      body_markdown, body_text, summary, tags_json, tags_text, status, immutable, content_hash,
      source_revision, revision, created_at, updated_at
    ) VALUES (
      @id, 'wiki', 'concept', @path, 'bulk-direct', 0, @title, '', 'text/markdown', 'markdown',
      @body, @bodyText, @summary, '[]', '', 'active', 0, @hash,
      1, 1, @now, @now
    )`
  );
  const tx = db.transaction((count) => {
    for (let index = 0; index < count; index += 1) {
      const page = index + bulkCount;
      const body = `# Direct Bulk ${page}\n`;
      insert.run({
        id: `doc_bulk_direct_${page}`,
        path: `wiki/bulk-direct/page-${String(page).padStart(5, '0')}.md`,
        title: `Direct Bulk ${page}`,
        body,
        bodyText: `Direct Bulk ${page}`,
        summary: `Direct bulk summary ${page}`,
        hash: `hash-${page}`,
        now
      });
    }
  });
  tx(50005 - bulkCount);
  db.close();
  const highLimitRows = listWikiDocs(bulkRoot, {
    layer: 'wiki',
    status: 'active',
    limit: 100000,
    includeBody: false
  }, bulkConfig);
  assert(highLimitRows.length === 50005, `wiki list should support limits above 50000, got ${highLimitRows.length}`);
}

function assertLazyWikiTreeChildren() {
  const treeRoot = tempDataRoot('local-rag-wiki-store-lazy-tree');
  const treeConfig = { wiki: { semanticSearchEnabled: false, embeddingProvider: 'disabled' } };
  initWiki(treeRoot, treeConfig);
  createWikiDoc(treeRoot, {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/alpha/root-page.md',
    title: 'Alpha Root Page',
    bodyMarkdown: '# Alpha Root Page\n'
  }, treeConfig);
  createWikiDoc(treeRoot, {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/alpha/nested/child.md',
    title: 'Nested Child',
    bodyMarkdown: '# Nested Child\n'
  }, treeConfig);
  createWikiDoc(treeRoot, {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/beta/leaf.md',
    title: 'Beta Leaf',
    bodyMarkdown: '# Beta Leaf\n'
  }, treeConfig);
  for (let index = 0; index < 5; index += 1) {
    createWikiDoc(treeRoot, {
      layer: 'wiki',
      type: 'concept',
      path: `wiki/paged/page-${String(index).padStart(2, '0')}.md`,
      title: `Paged ${index}`,
      bodyMarkdown: `# Paged ${index}\n`
    }, treeConfig);
  }
  createWikiDoc(treeRoot, {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/tagged/needle.md',
    title: 'Tagged Needle',
    bodyMarkdown: '# Tagged Needle\n',
    tags: ['needle-tag']
  }, treeConfig);
  createWikiFolder(treeRoot, { layer: 'wiki', path: 'wiki/empty', name: 'empty' }, treeConfig);

  const root = listWikiTreeChildren(treeRoot, { layer: 'wiki', parentPath: 'wiki', includeBody: false }, treeConfig);
  assert(root.parentPath === 'wiki', 'root tree parent should be wiki');
  assert(root.docs.length === 0, 'wiki root should not include nested descendant docs as direct docs');
  assert(root.folders.some((row) => row.path === 'wiki/alpha' && Number(row.child_doc_count || 0) === 2), 'root should include alpha folder with descendant count');
  assert(root.folders.some((row) => row.path === 'wiki/beta' && Number(row.child_doc_count || 0) === 1), 'root should include beta folder with descendant count');
  assert(root.folders.some((row) => row.path === 'wiki/empty' && Number(row.child_doc_count || 0) === 0), 'root should include persisted empty folders');

  const alpha = listWikiTreeChildren(treeRoot, { layer: 'wiki', parentPath: 'wiki/alpha', includeBody: false }, treeConfig);
  assert(alpha.docs.length === 1 && alpha.docs[0].path === 'wiki/alpha/root-page.md', 'expanded folder should return direct child docs');
  assert(!Object.prototype.hasOwnProperty.call(alpha.docs[0], 'body_markdown'), 'lazy tree docs should omit body_markdown by default');
  assert(alpha.folders.length === 1 && alpha.folders[0].path === 'wiki/alpha/nested', 'expanded folder should return direct child folders');

  const pagedFirst = listWikiTreeChildren(treeRoot, { layer: 'wiki', parentPath: 'wiki/paged', pageLimit: 2, includeBody: false }, treeConfig);
  assert(pagedFirst.docs.length === 2, 'first tree page should honor pageLimit');
  assert(pagedFirst.docs[0].path === 'wiki/paged/page-00.md', 'first tree page should start at the first direct doc');
  assert(pagedFirst.direct_doc_count === 5, 'tree page should report the full direct doc count');
  assert(pagedFirst.page_offset === 0, 'first tree page should report page offset 0');
  assert(pagedFirst.next_page_offset === 2, 'first tree page should expose the next offset');
  assert(pagedFirst.has_more_docs === true, 'first tree page should indicate more direct docs');
  const pagedSecond = listWikiTreeChildren(treeRoot, { layer: 'wiki', parentPath: 'wiki/paged', pageLimit: 2, pageOffset: pagedFirst.next_page_offset, includeBody: false }, treeConfig);
  assert(pagedSecond.docs.map((row) => row.path).join(',') === 'wiki/paged/page-02.md,wiki/paged/page-03.md', 'second tree page should continue from pageOffset');
  assert(pagedSecond.page_offset === 2, 'second tree page should report the requested page offset');
  assert(pagedSecond.next_page_offset === 4, 'second tree page should advance next offset by returned docs');
  assert(pagedSecond.has_more_docs === true, 'second tree page should still indicate more direct docs');
  const pagedLast = listWikiTreeChildren(treeRoot, { layer: 'wiki', parentPath: 'wiki/paged', pageLimit: 2, pageOffset: pagedSecond.next_page_offset, includeBody: false }, treeConfig);
  assert(pagedLast.docs.length === 1 && pagedLast.docs[0].path === 'wiki/paged/page-04.md', 'last tree page should return the remaining direct doc');
  assert(pagedLast.has_more_docs === false, 'last tree page should not indicate more direct docs');

  const listFirst = listWikiDocs(treeRoot, {
    layer: 'wiki',
    status: 'active',
    category: 'concept',
    sortMode: 'sidebar',
    limit: 2,
    offset: 0,
    includeBody: false
  }, treeConfig);
  const listSecond = listWikiDocs(treeRoot, {
    layer: 'wiki',
    status: 'active',
    category: 'concept',
    sortMode: 'sidebar',
    limit: 2,
    offset: 2,
    includeBody: false
  }, treeConfig);
  assert(listFirst.length === 2, 'wiki list first page should honor limit');
  assert(listSecond.length === 2, 'wiki list second page should honor offset');
  assert(!listSecond.some((row) => listFirst.some((first) => first.path === row.path)), 'wiki list pages should not overlap');
  assert(listFirst.every((row) => !Object.prototype.hasOwnProperty.call(row, 'body_markdown')), 'paged metadata list should omit body_markdown');

  const tagRows = listWikiDocs(treeRoot, {
    layer: 'wiki',
    status: 'active',
    tag: 'needle-tag',
    limit: 10,
    includeBody: false
  }, treeConfig);
  assert(tagRows.length === 1 && tagRows[0].path === 'wiki/tagged/needle.md', 'wiki list should filter by tag before paging');
}

function main() {
  assertWikiIndexCoverage();
  const dataRoot = tempDataRoot('local-rag-wiki-store');
  const init = initWiki(dataRoot);
  assert(init.ok, 'wiki init should succeed');
  const Database = require('better-sqlite3');
  const db = new Database(wikiDbPath(dataRoot));
  const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'view')").all().map((row) => row.name));
  const indexes = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map((row) => row.name));
  db.close();
  [
    'wiki_docs',
    'wiki_links',
    'wiki_claims',
    'wiki_evidence',
    'wiki_source_links',
    'wiki_assets',
    'wiki_events',
    'wiki_change_sets',
    'wiki_change_set_items',
    'wiki_lint_findings',
    'wiki_folders',
    'wiki_search_state',
    'wiki_search_doc_state',
    'wiki_search_rebuild_checkpoint',
    'search_index_sync_queue'
  ].forEach((name) => assert(tables.has(name), `missing table ${name}`));
  ['wiki_revisions', 'wiki_docs_fts', 'wiki_docs_trigram_fts', 'vector_sync_queue', 'wiki_vector_state']
    .forEach((name) => assert(!tables.has(name), `legacy table must not exist: ${name}`));
  assert(indexes.has('idx_wiki_docs_tree'), 'wiki tree index should exist');
  ['doc_chunks', 'doc_parents', 'parents'].forEach((name) => assert(!tables.has(name), `chunk table should not exist: ${name}`));

  const docs = listWikiDocs(dataRoot, { limit: 100 });
  const paths = new Set(docs.map((row) => row.path));
  assert(paths.has('schema.md'), 'schema seed missing');
  assert(paths.has('log.md'), 'log seed missing');
  assert(!paths.has('wiki/overview.md'), 'overview seed should be removed');
  assert(paths.has('index.md'), 'deterministic Wiki index seed missing');
  const deterministicIndex = getWikiDoc(dataRoot, 'index.md');
  assert(deterministicIndex.layer === 'system' && deterministicIndex.type === 'index', 'index should remain a system-owned derived page');
  assert(deterministicIndex.body_markdown.startsWith('# Wiki Index'), 'index should use deterministic Wiki Index content');
  initWiki(dataRoot);
  const deterministicIndexAfterReinit = getWikiDoc(dataRoot, 'index.md');
  assert(deterministicIndexAfterReinit.content_hash === deterministicIndex.content_hash, 'repeated current-only migration must preserve current Wiki content');
  assert(slugify('한글 테스트', 'fallback') === '한글-테스트', 'slugify should preserve Hangul syllables');
  assert(slugify('Café 한글', 'fallback') === 'cafe-한글', 'slugify should preserve Hangul and strip Latin accents');

  assertDerivedIndexRepair();
  assertLargeWikiListSupportsKnowledgeTree();
  assertLazyWikiTreeChildren();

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
  assert(getWikiDoc(dataRoot, 'index.md')?.body_markdown.includes(`[[${page.path}|`), 'creating wiki pages should refresh the deterministic index');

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
  const wikiRows = listWikiDocs(dataRoot, { layer: 'wiki', limit: 100 });
  const linkedWiki = wikiRows.find((row) => row.path === 'wiki/sources/immutable-raw.md');
  assert(Number(linkedWiki?.source_link_count || 0) === 1, 'wiki page should expose linked raw source count');
  assert(linkedWiki.linked_raw_paths.includes(movedRaw.path), 'wiki page should expose linked raw source path');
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
