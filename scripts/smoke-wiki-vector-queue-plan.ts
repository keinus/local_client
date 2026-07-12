/* eslint-disable no-console */
const Database = require('better-sqlite3');
const {
  initWiki,
  wikiDbPath
} = require('../src/wikiStore');
const { closeAllAppDbs } = require('../src/sqliteDb');
const { assert, tempDataRoot } = require('./wiki-smoke-utils');

const QUEUE_ROWS = 4096;
const FINALIZE_PENDING_ROWS = 128;
const FINALIZE_COLUMNS = [
  'finalize_pending',
  'finalize_table_name',
  'finalize_mode',
  'finalize_status',
  'finalize_revision'
];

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
    `INSERT INTO vector_sync_queue(
       id, doc_id, op, attempts, last_error, finalize_pending, created_at, updated_at
     )
     VALUES (@id, @doc_id, 'upsert', 0, '', @finalize_pending, @created_at, @created_at)`
  );
  const tx = db.transaction(() => {
    for (let index = 0; index < QUEUE_ROWS; index += 1) {
      const suffix = String(index).padStart(8, '0');
      insert.run({
        id: `queue_plan_${suffix}`,
        doc_id: `doc_plan_${suffix}`,
        finalize_pending: index < FINALIZE_PENDING_ROWS ? 1 : 0,
        created_at: `2026-01-01T00:00:${suffix}Z`
      });
    }
  });
  tx();
}

function testQueuePlan() {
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
    const readyIndex = indexes.find((row) => row.name === 'idx_vector_sync_queue_ready');
    assert(
      JSON.stringify(readyIndex?.columns || []) === JSON.stringify(['finalize_pending', 'created_at', 'id']),
      `idx_vector_sync_queue_ready should cover finalize_pending, created_at, id, got ${JSON.stringify(indexes)}`
    );

    const planRows = db.prepare(
      `EXPLAIN QUERY PLAN
       SELECT * FROM vector_sync_queue
       WHERE finalize_pending = 0 AND doc_id != ?
       ORDER BY created_at, id
       LIMIT ?`
    ).all('', 64);
    const plan = planRows.map((row) => String(row.detail || '')).join(' | ');
    assert(!/USE TEMP B-TREE FOR ORDER BY/i.test(plan), `queue drain query should not sort through a temporary B-tree: ${plan}`);
    assert(
      plan.includes('idx_vector_sync_queue_ready'),
      `queue drain query should use idx_vector_sync_queue_ready, got ${plan}`
    );

    const selected = db.prepare(
      `SELECT id, finalize_pending
       FROM vector_sync_queue
       WHERE finalize_pending = 0 AND doc_id != ?
       ORDER BY created_at, id
       LIMIT ?`
    ).all('', 64);
    assert(selected.length === 64, `queue drain should return 64 ready rows, got ${selected.length}`);
    assert(selected.every((row) => Number(row.finalize_pending) === 0), 'queue drain should exclude finalize-pending rows');
    assert(
      selected[0]?.id === `queue_plan_${String(FINALIZE_PENDING_ROWS).padStart(8, '0')}`,
      `queue drain should skip the oldest finalize-pending rows, got ${selected[0]?.id || 'none'}`
    );

    return {
      queueRows: QUEUE_ROWS,
      finalizePendingRows: FINALIZE_PENDING_ROWS,
      readyIndex,
      firstReadyId: selected[0].id,
      plan: planRows.map((row) => row.detail)
    };
  } finally {
    db.close();
  }
}

function createLegacyQueueDatabase(dataRoot, config) {
  const db = new Database(wikiDbPath(dataRoot, config));
  try {
    db.exec(
      `CREATE TABLE vector_sync_queue (
        id TEXT PRIMARY KEY,
        doc_id TEXT NOT NULL,
        op TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`
    );
    db.prepare(
      `INSERT INTO vector_sync_queue(id, doc_id, op, attempts, last_error, created_at, updated_at)
       VALUES (?, ?, 'upsert', 0, '', ?, ?)`
    ).run('legacy_queue_1', 'legacy_doc_1', '2025-01-01T00:00:00.000Z', '2025-01-01T00:00:00.000Z');
  } finally {
    db.close();
  }
}

function testLegacyMigration() {
  const dataRoot = tempDataRoot('local-rag-wiki-vector-queue-legacy');
  const config = queueConfig();
  createLegacyQueueDatabase(dataRoot, config);

  initWiki(dataRoot, config);
  closeAllAppDbs();

  const db = new Database(wikiDbPath(dataRoot, config));
  try {
    const columns = db.prepare("SELECT name FROM pragma_table_info('vector_sync_queue') ORDER BY cid ASC").all()
      .map((row) => String(row.name || ''));
    for (const column of FINALIZE_COLUMNS) {
      assert(columns.includes(column), `legacy migration should add vector_sync_queue.${column}, got ${JSON.stringify(columns)}`);
    }

    const indexes = db.prepare("SELECT name FROM pragma_index_list('vector_sync_queue') ORDER BY name ASC").all()
      .map((row) => ({
        name: String(row.name || ''),
        columns: indexColumns(db, String(row.name || ''))
      }));
    const readyIndex = indexes.find((row) => row.name === 'idx_vector_sync_queue_ready');
    assert(
      JSON.stringify(readyIndex?.columns || []) === JSON.stringify(['finalize_pending', 'created_at', 'id']),
      `legacy migration should create idx_vector_sync_queue_ready, got ${JSON.stringify(indexes)}`
    );

    const legacyRow = db.prepare('SELECT * FROM vector_sync_queue WHERE id = ?').get('legacy_queue_1');
    assert(legacyRow, 'legacy migration should preserve the queued row');
    assert(Number(legacyRow.finalize_pending) === 0, 'legacy migration should default finalize_pending to 0');
    assert(String(legacyRow.finalize_table_name || '') === '', 'legacy migration should default finalize_table_name');
    assert(String(legacyRow.finalize_mode || '') === '', 'legacy migration should default finalize_mode');
    assert(String(legacyRow.finalize_status || '') === '', 'legacy migration should default finalize_status');
    assert(Number(legacyRow.finalize_revision) === 0, 'legacy migration should default finalize_revision to 0');
    const vectorState = db.prepare(
      `SELECT requires_full_rebuild, reason, generation, indexed_table_name
       FROM wiki_vector_state WHERE id = 1`
    ).get();
    assert(Number(vectorState?.requires_full_rebuild || 0) === 0,
      'legacy migration should create a clean singleton wiki_vector_state row');
    assert(Number(vectorState?.generation || 0) === 0,
      'legacy migration should default vector state generation to zero');
    assert(String(vectorState?.indexed_table_name || '') === '',
      'legacy migration should default indexed table identity to empty');

    return {
      columns: FINALIZE_COLUMNS,
      readyIndex,
      legacyRowPreserved: true,
      vectorState
    };
  } finally {
    db.close();
  }
}

function main() {
  const queuePlan = testQueuePlan();
  const legacyMigration = testLegacyMigration();
  console.log(JSON.stringify({
    ok: true,
    queuePlan,
    legacyMigration
  }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
