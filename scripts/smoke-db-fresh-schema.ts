/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { initWiki, createWikiDoc } = require('../src/wikiStore');
const { getAppDb, closeAllAppDbs } = require('../src/sqliteDb');
const { openAgenticSessionDb } = require('../src/agentic/sessionDb');

function assert(condition, message) {
  if (!condition) throw new Error(`SMOKE FAIL: fresh DB schema: ${message}`);
}

function tableNames(db) {
  return db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all()
    .map((row) => String(row.name || ''));
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fresh-db-schema-'));
  const config = {
    wiki: {
      databaseFile: 'wiki.sqlite',
      searchSyncMode: 'manual',
      semanticSearchEnabled: false,
      embeddingProvider: 'disabled'
    }
  };
  try {
    initWiki(dataRoot, config);
    const db = getAppDb(dataRoot, config);
    const tables = tableNames(db);
    for (const name of [
      'wiki_docs', 'wiki_search_state', 'wiki_search_doc_state',
      'wiki_search_rebuild_checkpoint', 'search_index_sync_queue'
    ]) {
      assert(tables.includes(name), `current table missing: ${name}`);
    }
    for (const name of ['wiki_docs_fts', 'wiki_docs_trigram_fts', 'vector_sync_queue', 'wiki_vector_state']) {
      assert(!tables.includes(name), `legacy table must not be created: ${name}`);
    }
    const wikiColumns = db.prepare("SELECT name FROM pragma_table_info('wiki_docs') ORDER BY cid").all()
      .map((row) => String(row.name || ''));
    for (const name of ['vector_hash', 'vector_status', 'vector_updated_at', 'vector_indexed_revision']) {
      assert(!wikiColumns.includes(name), `legacy wiki_docs column must not be created: ${name}`);
    }

    db.prepare('DELETE FROM search_index_sync_queue').run();
    const doc = createWikiDoc(dataRoot, {
      path: 'wiki/fresh.md',
      title: 'Fresh schema',
      body_markdown: '# Fresh schema\n\nLanceDB-only search projection.'
    }, config);
    const queued = db.prepare('SELECT doc_id, op, target_revision FROM search_index_sync_queue WHERE doc_id = ?').get(doc.id);
    assert(queued?.op === 'upsert', 'document write must use the current search projection queue');
    assert(Number(queued?.target_revision || 0) === Number(doc.revision || 0), 'queued revision must match the document');

    const agenticDb = openAgenticSessionDb(dataRoot);
    try {
      const approvalColumns = agenticDb.prepare("SELECT name FROM pragma_table_info('approvals') ORDER BY cid").all()
        .map((row) => String(row.name || ''));
      for (const name of ['run_id', 'tool_call_id', 'tool_name', 'arguments_json', 'cwd', 'replay_result_json']) {
        assert(approvalColumns.includes(name), `fresh agentic approvals column missing: ${name}`);
      }
      const threadColumns = agenticDb.prepare("SELECT name FROM pragma_table_info('agentic_threads') ORDER BY cid").all()
        .map((row) => String(row.name || ''));
      assert(threadColumns.includes('continuation_state_json'), 'fresh agentic thread schema is incomplete');
    } finally {
      agenticDb.close();
    }

    const repoRoot = path.resolve(__dirname, '..', '..');
    const wikiSource = fs.readFileSync(path.join(repoRoot, 'src', 'wikiStore.ts'), 'utf8');
    const agenticSource = fs.readFileSync(path.join(repoRoot, 'src', 'agentic', 'sessionDb.ts'), 'utf8');
    const historySource = fs.readFileSync(path.join(repoRoot, 'src', 'historyStore.ts'), 'utf8');
    assert(!wikiSource.includes('ALTER TABLE'), 'wiki schema must not contain in-place migrations');
    assert(!agenticSource.includes('ALTER TABLE'), 'agentic schema must not contain in-place migrations');
    assert(!historySource.includes('migrateLegacyHistory'), 'legacy JSON history migration must be removed');

    console.log(JSON.stringify({ ok: true, wikiTables: tables.length, queuedDocId: doc.id }));
  } finally {
    closeAllAppDbs();
    fs.rmSync(dataRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err?.stack || err}`);
  process.exitCode = 1;
});
