/* eslint-disable no-console */
const path = require('node:path');
const Database = require('better-sqlite3');
const { Worker } = require('node:worker_threads');
const {
  initWiki,
  wikiDbPath
} = require('../src/wikiStore');
const { closeAllAppDbs } = require('../src/sqliteDb');
const { assert, tempDataRoot } = require('./wiki-smoke-utils');

const QUEUE_ROWS = 1001;

function vectorConfig() {
  return {
    databaseMode: 'file',
    semanticSearchEnabled: true,
    embeddingProvider: 'openai_compatible',
    embeddingModel: 'queue-drain-smoke',
    embeddingDimensions: 8,
    embeddingBaseUrl: 'http://127.0.0.1:1/v1',
    embeddingTokenEnv: '',
    embeddingTimeoutMs: 1000,
    vectorSyncMode: 'manual',
    vectorSyncBatchSize: 64
  };
}

function seedPreSyncedQueue(db) {
  const insertDoc = db.prepare(
    `INSERT INTO wiki_docs(
       id, layer, type, path, title, body_markdown, body_text, content_hash,
       vector_status, vector_indexed_revision, revision, created_at, updated_at
     ) VALUES (
       @id, 'wiki', 'concept', @path, @title, @body, @body, @content_hash,
       'synced', 1, 1, @created_at, @created_at
     )`
  );
  const insertQueue = db.prepare(
    `INSERT INTO vector_sync_queue(id, doc_id, op, attempts, last_error, created_at, updated_at)
     VALUES (@queue_id, @id, 'upsert', 0, '', @created_at, @created_at)`
  );
  const tx = db.transaction(() => {
    for (let index = 0; index < QUEUE_ROWS; index += 1) {
      const suffix = String(index).padStart(4, '0');
      const row = {
        id: `doc_drain_total_${suffix}`,
        queue_id: `queue_drain_total_${suffix}`,
        path: `wiki/smoke/drain-total-${suffix}.md`,
        title: `Drain Total ${suffix}`,
        body: `# Drain Total ${suffix}\n\nPre-synced queue fixture.`,
        content_hash: `smoke_hash_${suffix}`,
        created_at: `2026-01-01T00:00:${suffix}Z`
      };
      insertDoc.run(row);
      insertQueue.run(row);
    }
  });
  tx();
}

function runVectorWorker(workerData): Promise<any> {
  const workerFile = path.join(__dirname, '..', 'src', 'workers', 'wikiVectorSyncWorker.js');
  return new Promise((resolve, reject) => {
    const messages: any[] = [];
    let settled = false;
    const worker = new Worker(workerFile, { workerData });
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      Promise.resolve(worker.terminate()).finally(() => fn(value));
    };
    worker.on('message', (message) => {
      messages.push(message);
      if (message?.type === 'result') {
        finish(resolve, { result: message.result, messages });
      } else if (message?.type === 'error') {
        finish(reject, new Error(`${message.error?.code || 'worker_error'}:${message.error?.message || 'unknown'}`));
      }
    });
    worker.on('error', (err) => finish(reject, err));
    worker.on('exit', (code) => {
      if (!settled) finish(reject, new Error(`worker_exit_${code}_without_result`));
    });
  });
}

async function main() {
  const dataRoot = tempDataRoot('local-rag-wiki-vector-drain-total');
  const wikiConfig = vectorConfig();
  const config = { wiki: wikiConfig };
  initWiki(dataRoot, config);
  closeAllAppDbs();

  const seedDb = new Database(wikiDbPath(dataRoot, config));
  try {
    seedPreSyncedQueue(seedDb);
  } finally {
    seedDb.close();
  }

  const { result, messages } = await runVectorWorker({
    mode: 'retry',
    dataRoot,
    wikiConfig,
    limit: QUEUE_ROWS,
    batchSize: 64,
    progressTotal: QUEUE_ROWS,
    progressIntervalMs: 1
  });

  assert(result?.ok, `worker bulk drain should succeed: ${JSON.stringify(result?.errors || [])}`);
  assert(Number(result.processed || 0) === QUEUE_ROWS, `worker should process all ${QUEUE_ROWS} rows, got ${result.processed}`);
  assert(Number(result.failed || 0) === 0, `worker should not fail pre-synced rows, got ${result.failed}`);
  assert(Number(result.skipped || 0) === 0, `worker should not skip pre-synced rows, got ${result.skipped}`);
  assert(Number(result.remaining || 0) === 0, `worker should leave no queued rows, got ${result.remaining}`);

  const verifyDb = new Database(wikiDbPath(dataRoot, config), { readonly: true });
  let remaining;
  try {
    remaining = Number(verifyDb.prepare('SELECT COUNT(*) AS n FROM vector_sync_queue').get().n || 0);
  } finally {
    verifyDb.close();
  }
  assert(remaining === 0, `worker should clear the full queue, got ${remaining}`);

  console.log(JSON.stringify({
    ok: true,
    processed: result.processed,
    remaining,
    statusMessages: messages.filter((message) => message?.type === 'status').length
  }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
