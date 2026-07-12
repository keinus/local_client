/* eslint-disable no-console */
const Database = require('better-sqlite3');
const {
  initWiki,
  wikiDbPath
} = require('../src/wikiStore');
const { closeAllAppDbs } = require('../src/sqliteDb');
const { assert, tempDataRoot } = require('./wiki-smoke-utils');

const QUEUE_ROWS = 4096;

function queueConfig() {
  return {
    wiki: {
      databaseMode: 'file',
      semanticSearchEnabled: false,
      embeddingProvider: 'disabled',
      vectorSyncMode: 'manual'
    }
  };
}

function indexColumns(db, indexName) {
  return db.prepare('SELECT name FROM pragma_index_info(?) ORDER BY seqno ASC')
    .all(indexName)
    .map((row) => String(row.name || ''));
}

function seedQueue(db) {
  const insert = db.prepare(
    `INSERT INTO vector_sync_queue(id, doc_id, op, attempts, last_error, created_at, updated_at)
     VALUES (@id, @doc_id, 'upsert', 0, '', @created_at, @created_at)`
  );
  const tx = db.transaction(() => {
    for (let index = 0; index < QUEUE_ROWS; index += 1) {
      const suffix = String(index).padStart(8, '0');
      insert.run({
        id: `queue_plan_${suffix}`,
        doc_id: `doc_plan_${suffix}`,
        created_at: `2026-01-01T00:00:${suffix}Z`
      });
    }
  });
  tx();
}

function main() {
  const dataRoot = tempDataRoot('local-rag-wiki-vector-queue-plan');
  const config = queueConfig();
  initWiki(dataRoot, config);
  closeAllAppDbs();

  const db = new Database(wikiDbPath(dataRoot, config));
  try {
    seedQueue(db);
    db.exec('ANALYZE vector_sync_queue');

    const indexes = db.prepare("SELECT name FROM pragma_index_list('vector_sync_queue') ORDER BY name ASC").all()
      .map((row) => ({
        name: String(row.name || ''),
        columns: indexColumns(db, String(row.name || ''))
      }));
    const createdAtIndexes = indexes.filter((row) => row.columns[0] === 'created_at');
    assert(
      createdAtIndexes.length > 0,
      `vector_sync_queue should have an index led by created_at, got ${JSON.stringify(indexes)}`
    );

    const planRows = db.prepare(
      `EXPLAIN QUERY PLAN
       SELECT * FROM vector_sync_queue
       WHERE doc_id != ?
       ORDER BY created_at
       LIMIT ?`
    ).all('', 64);
    const plan = planRows.map((row) => String(row.detail || '')).join(' | ');
    assert(!/USE TEMP B-TREE FOR ORDER BY/i.test(plan), `queue drain query should not sort through a temporary B-tree: ${plan}`);
    assert(
      createdAtIndexes.some((row) => plan.includes(row.name)),
      `queue drain query should use a created_at index, got ${plan}`
    );

    console.log(JSON.stringify({
      ok: true,
      queueRows: QUEUE_ROWS,
      createdAtIndexes,
      plan: planRows.map((row) => row.detail)
    }));
  } finally {
    db.close();
  }
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
