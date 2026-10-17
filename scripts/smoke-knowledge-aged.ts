/* eslint-disable no-console */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const wiki = require('../src/wikiStore');
const { closeAllAppDbs, closeAppDb } = require('../src/sqliteDb');
const { listAgedKnowledge, reviewAgedKnowledge, deleteAgedKnowledge } = require('../src/knowledge/agedKnowledge');
const { registerKnowledgeAgingIpc } = require('../src/ipc/registerKnowledgeAgingIpc');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'knowledge-aged-smoke-'));
  const restored = path.join(root, 'restored');
  const config = { wiki: { semanticSearchEnabled: false, embeddingProvider: 'disabled' } };
  try {
    let db = wiki.knowledgeStoreInternals.openWikiDb(root, config);
    // Upgrade an existing DB without review metadata.
    db.exec('DROP TABLE wiki_doc_reviews');
    closeAppDb(root, config);
    db = wiki.knowledgeStoreInternals.openWikiDb(root, config);
    assert(db.prepare("SELECT name FROM sqlite_master WHERE name='wiki_doc_reviews'").get());
    function create(name, age, freshnessStatus = 'current', layer = 'wiki') {
      const doc = wiki.createWikiDoc(root, { layer, path: `${layer}/${name}.md`, title: name, bodyMarkdown: '# ' + name,
        freshnessStatus }, config);
      db.prepare('UPDATE wiki_docs SET updated_at=? WHERE id=?').run(new Date(Date.now() - age * 86400000).toISOString(), doc.id);
      return wiki.getWikiDoc(root, doc.id, config);
    }
    const old = create('old', 120), ancient = create('ancient', 400), recent = create('recent', 10);
    const boundary = create('boundary', 90), conflict = create('conflict', 110, 'conflict');
    const source = create('source', 500, 'current', 'raw');
    const initial = listAgedKnowledge(root, {}, config);
    assert.equal(initial.days, 90);
    assert.deepEqual(initial.rows.map((row) => row.id), [ancient.id, old.id, conflict.id, boundary.id]);
    assert(!initial.rows.some((row) => row.id === source.id || row.id === recent.id));
    assert.equal(listAgedKnowledge(root, { limit: 2, offset: 2 }, config).rows[0].id, conflict.id);
    assert.equal(listAgedKnowledge(root, { query: 'OLD' }, config).total, 1);
    assert.equal(listAgedKnowledge(root, { query: '%' }, config).total, 0, 'search is literal');
    assert.throws(() => listAgedKnowledge(root, { days: -1 }, config));
    const items = [old, conflict].map(({ id, revision }) => ({ id, revision }));
    const queueBefore = db.prepare('SELECT * FROM search_index_sync_queue ORDER BY id').all();
    const review = reviewAgedKnowledge(root, { items }, config);
    assert.equal(review.reviewedCount, 2);
    assert.equal(listAgedKnowledge(root, {}, config).total, 2);
    for (const doc of [old, conflict]) {
      const after = wiki.getWikiDoc(root, doc.id, config);
      for (const key of ['body_markdown', 'updated_at', 'revision', 'content_hash', 'freshness_status']) assert.equal(after[key], doc[key], key + ' must not change');
    }
    assert.deepEqual(db.prepare('SELECT * FROM search_index_sync_queue ORDER BY id').all(), queueBefore, 'review must not reindex');
    closeAppDb(root, config);
    db = wiki.knowledgeStoreInternals.openWikiDb(root, config);
    assert.equal(db.prepare('SELECT last_reviewed_at FROM wiki_doc_reviews WHERE doc_id=?').get(old.id).last_reviewed_at, review.reviewedAt);
    db.prepare('UPDATE wiki_doc_reviews SET last_reviewed_at=? WHERE doc_id=?').run(new Date(Date.now() - 91 * 86400000).toISOString(), old.id);
    assert(listAgedKnowledge(root, {}, config).rows.some((row) => row.id === old.id), 'reviewed docs return after the interval');
    assert.throws(() => reviewAgedKnowledge(root, { items: [{ id: ancient.id, revision: ancient.revision }, { id: recent.id, revision: 999 }] }, config), /document_changed/);
    assert(!db.prepare('SELECT 1 FROM wiki_doc_reviews WHERE doc_id=?').get(ancient.id), 'failed batch is atomic');
    assert.throws(() => deleteAgedKnowledge(root, { items: [{ id: ancient.id, revision: ancient.revision }, { id: source.id, revision: source.revision }] }, config));
    assert(wiki.getWikiDoc(root, ancient.id, config), 'mixed-layer delete must roll back');
    assert.throws(() => reviewAgedKnowledge(root, { items: [items[0], items[0]] }, config));
    // Exercise the registered IPC boundary, including malicious/invalid shapes.
    const handlers = new Map();
    registerKnowledgeAgingIpc({ ipcMain: { handle: (name, handler) => handlers.set(name, handler) }, dataRoot: root, getConfig: () => config, ensureInitialized: () => {} });
    assert.equal(handlers.size, 3);
    assert.throws(() => handlers.get('knowledge:list-aged')({}, []));
    assert.throws(() => handlers.get('knowledge:review-aged')({}, { items: [{ id: source.id, revision: 1 }] }));
    assert.equal(handlers.get('knowledge:list-aged')({}, { days: 365 }).total, 1);
    // Manual Wikis with review dates must retain those dates in KB ZIP backups too.
    const zipPath = path.join(root, 'reviewed.zip');
    await wiki.exportKbZip(root, { zipPath }, config);
    const { isV3Archive } = require('../src/knowledge/kbArchiveV3');
    assert.equal(isV3Archive(zipPath), false, 'review metadata preserves the existing text-only ZIP format');
    await wiki.importKbZip(restored, { zipPath }, config);
    const restoredDoc = wiki.getWikiDoc(restored, conflict.path, config);
    const restoredDb = wiki.knowledgeStoreInternals.openWikiDb(restored, config);
    assert.equal(restoredDb.prepare('SELECT last_reviewed_at FROM wiki_doc_reviews WHERE doc_id=?').get(restoredDoc.id).last_reviewed_at, review.reviewedAt);
    const earlierReview = '2020-01-01T00:00:00.000Z';
    restoredDb.prepare('UPDATE wiki_doc_reviews SET last_reviewed_at=?').run(earlierReview);
    await wiki.importKbZip(restored, { zipPath, conflictPolicy: 'skip' }, config);
    assert.equal(restoredDb.prepare('SELECT last_reviewed_at FROM wiki_doc_reviews WHERE doc_id=?').get(restoredDoc.id).last_reviewed_at, earlierReview);
    await wiki.importKbZip(restored, { zipPath, conflictPolicy: 'overwrite' }, config);
    assert.equal(restoredDb.prepare('SELECT last_reviewed_at FROM wiki_doc_reviews WHERE doc_id=?').get(restoredDoc.id).last_reviewed_at, review.reviewedAt);
    // Image-containing KBs continue using v3 and restore review metadata there too.
    require('../src/knowledge/schema').ensureKnowledgeSchema(db);
    const { putBlob } = require('../src/knowledge/assetStore');
    const png = await require('sharp')({ create: { width: 2, height: 2, channels: 3, background: '#ffffff' } }).png().toBuffer();
    const blobId = putBlob(root, db, png, 'image/png');
    wiki.createWikiDoc(root, { path: 'wiki/image.md', title: 'image', bodyMarkdown: `![image](kb-asset:${blobId})` }, config);
    const richZip = path.join(root, 'reviewed-rich.zip');
    await wiki.exportKbZip(root, { zipPath: richZip }, config);
    assert.equal(isV3Archive(richZip), true);
    const richRestored = path.join(root, 'restored-rich');
    await wiki.importKbZip(richRestored, { zipPath: richZip }, config);
    const richDb = wiki.knowledgeStoreInternals.openWikiDb(richRestored, config);
    const richDoc = wiki.getWikiDoc(richRestored, conflict.path, config);
    assert.equal(richDb.prepare('SELECT last_reviewed_at FROM wiki_doc_reviews WHERE doc_id=?').get(richDoc.id).last_reviewed_at, review.reviewedAt);
    const removed = deleteAgedKnowledge(root, { items }, config);
    assert.equal(removed.deletedCount, 2);
    assert.equal(wiki.getWikiDoc(root, old.id, config), null);
    assert(!db.prepare('SELECT 1 FROM wiki_doc_reviews WHERE doc_id=?').get(old.id));
    assert(wiki.getWikiDoc(root, recent.id, config), 'unselected Wiki survives');
    // Entire DB selection, independent of lazy-loaded renderer folders.
    db.transaction(() => {
      const insert = db.prepare(`INSERT INTO wiki_docs(id,layer,type,path,title,body_markdown,body_text,content_hash,created_at,updated_at)
        VALUES(?, 'wiki', 'concept', ?, ?, '', '', '', ?, ?)`);
      const date = new Date(Date.now() - 200 * 86400000).toISOString();
      for (let i = 0; i < 105; i++) insert.run('bulk-' + i, `wiki/nested/bulk-${String(i).padStart(3, '0')}.md`, 'bulk ' + i, date, date);
    })();
    const page = listAgedKnowledge(root, { query: 'bulk', offset: 100 }, config);
    assert.equal(page.total, 105); assert.equal(page.rows.length, 5);
    console.log(JSON.stringify({ ok: true, suite: 'knowledge-aged', checks: ['90-day boundary', 'pagination', 'atomic bulk actions', 'unchanged RAG metadata', 'IPC', 'persistence', 'KB ZIP'] }));
  } finally {
    closeAllAppDbs();
    assert(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep + 'knowledge-aged-smoke-'));
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}

main().catch((error) => { console.error('SMOKE FAIL:', error.stack || error); process.exitCode = 1; });
