/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  closeAppDb,
  estimateAppDbMemory,
  flushAppDb,
  getAppDb,
  getAppDbInitializationInfo,
  runAppDbMaintenance
} = require('../src/sqliteDb');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-sqlite-memory-disabled-'));
  const config = {
    wiki: {
      databaseFile: 'llm_wiki.sqlite',
      databaseMode: 'memory'
    }
  };
  const dbPath = path.join(dataRoot, 'llm_wiki.sqlite');
  const Database = require('better-sqlite3');
  const fileDb = new Database(dbPath);
  fileDb.exec('CREATE TABLE sample(id TEXT PRIMARY KEY, value TEXT NOT NULL)');
  fileDb.prepare('INSERT INTO sample(id, value) VALUES (?, ?)').run('before', 'disk');
  fileDb.close();

  const db = getAppDb(dataRoot, config);
  const info = getAppDbInitializationInfo(dataRoot, config);
  assert(info.mode === 'file', `memory sqlite requests should be coerced to file mode, got ${info.mode}`);
  assert(db.memory !== true, 'app db must not be opened as an in-memory sqlite database');
  assert(db.exec === Database.prototype.exec && db.prepare === Database.prototype.prepare,
    'file-backed SQLite must use native methods without memory-mode write tracking');
  assert(getAppDb(dataRoot, { wiki: { databaseMode: 'file' } }) === db, 'legacy mode must reuse the file connection');
  assert(db.prepare('SELECT value FROM sample WHERE id = ?').get('before').value === 'disk', 'file db should read existing file data');
  db.prepare('INSERT INTO sample(id, value) VALUES (?, ?)').run('after', 'file');

  const dirtyEstimate = estimateAppDbMemory(dataRoot, config);
  assert(dirtyEstimate.mode === 'file', `estimate mode mismatch ${dirtyEstimate.mode}`);
  assert(dirtyEstimate.dirty === false, 'file db estimate should not expose memory dirty state');
  assert(dirtyEstimate.generation === 0, 'file db must preserve the legacy generation field');
  assert(Number(dirtyEstimate.loadedBytes || 0) === 0, 'file db should not load the sqlite image into JS memory');
  assert(dirtyEstimate.peakLoadBytes === dirtyEstimate.estimatedResidentBytes, 'file mode should not add sqlite image load peak');
  assert(dirtyEstimate.peakFlushBytes === dirtyEstimate.estimatedResidentBytes, 'file mode should not add sqlite image flush peak');

  const flush = flushAppDb(dataRoot, config, { force: true });
  assert(flush.skipped === 'file_mode', `file mode flush should be skipped, got ${flush.skipped || 'none'}`);
  const persisted = new Database(dbPath, { readonly: true });
  try {
    assert(persisted.prepare('SELECT COUNT(*) AS n FROM sample').get().n === 2, 'file db writes should persist without memory flush');
  } finally {
    persisted.close();
  }

  db.exec(`
CREATE TABLE wiki_docs (
  id TEXT PRIMARY KEY,
  layer TEXT NOT NULL
);
CREATE TABLE wiki_revisions (
  id TEXT PRIMARY KEY,
  doc_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  body_markdown TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  change_summary TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE wiki_events (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  doc_id TEXT,
  message TEXT NOT NULL,
  meta_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE TABLE history_threads (
  thread_id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  model_id TEXT NOT NULL DEFAULT '',
  kb_id TEXT NOT NULL DEFAULT '',
  rag_enabled INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE history_messages (
  message_id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  client_request_id TEXT NOT NULL DEFAULT '',
  FOREIGN KEY(thread_id) REFERENCES history_threads(thread_id) ON DELETE CASCADE
);
`);
  db.prepare("INSERT INTO wiki_docs(id, layer) VALUES ('doc-a', 'wiki'), ('raw-a', 'raw')").run();
  const revInsert = db.prepare(
    `INSERT INTO wiki_revisions(id, doc_id, revision, body_markdown, created_at)
     VALUES (?, 'doc-a', ?, ?, ?)`
  );
  for (let index = 1; index <= 12; index += 1) {
    revInsert.run(`rev-${index}`, index, 'x'.repeat(index), new Date(Date.UTC(2026, 0, index)).toISOString());
  }
  const rawRevInsert = db.prepare(
    `INSERT INTO wiki_revisions(id, doc_id, revision, body_markdown, created_at)
     VALUES (?, 'raw-a', ?, ?, ?)`
  );
  for (let index = 1; index <= 12; index += 1) {
    rawRevInsert.run(`raw-rev-${index}`, index, `raw-${index}`, new Date(Date.UTC(2026, 1, index)).toISOString());
  }
  const eventInsert = db.prepare(
    `INSERT INTO wiki_events(id, event_type, message, meta_json, created_at)
     VALUES (?, 'smoke', ?, '{}', ?)`
  );
  for (let index = 1; index <= 6; index += 1) {
    eventInsert.run(`event-old-${index}`, 'old', new Date(Date.UTC(2024, 0, index)).toISOString());
  }
  for (let index = 1; index <= 2; index += 1) {
    eventInsert.run(`event-new-${index}`, 'new', new Date(Date.UTC(2026, 0, index)).toISOString());
  }
  const threadInsert = db.prepare(
    `INSERT INTO history_threads(thread_id, created_at, updated_at)
     VALUES (?, ?, ?)`
  );
  const msgInsert = db.prepare(
    `INSERT INTO history_messages(message_id, thread_id, role, content, created_at)
     VALUES (?, ?, 'user', ?, ?)`
  );
  const oldMs = Date.UTC(2024, 0, 1);
  const newMs = Date.UTC(2026, 0, 1);
  threadInsert.run('old-thread', oldMs, oldMs);
  msgInsert.run('old-msg', 'old-thread', 'old', oldMs);
  threadInsert.run('new-thread', newMs, newMs);
  for (let index = 1; index <= 5; index += 1) {
    msgInsert.run(`new-msg-${index}`, 'new-thread', `new-${index}`, newMs + index);
  }

  const maintenance = runAppDbMaintenance(dataRoot, config, {
    nowMs: Date.UTC(2026, 4, 20),
    revisionKeepLatestPerDoc: 3,
    eventRetentionDays: 30,
    eventKeepMin: 2,
    historyRetentionDays: 30,
    historyKeepThreads: 1,
    historyMessagesPerThread: 2,
    vacuum: true
  });
  assert(maintenance.deletedRevisions === 9, `expected 9 deleted revisions, got ${maintenance.deletedRevisions}`);
  assert(maintenance.deletedEvents === 6, `expected 6 deleted events, got ${maintenance.deletedEvents}`);
  assert(maintenance.deletedHistoryThreads === 1, `expected 1 deleted history thread, got ${maintenance.deletedHistoryThreads}`);
  assert(maintenance.deletedHistoryMessages >= 3, `expected at least 3 deleted history messages, got ${maintenance.deletedHistoryMessages}`);
  assert(db.prepare("SELECT COUNT(*) AS n FROM wiki_revisions WHERE doc_id = 'doc-a'").get().n === 3, 'revision retention should keep latest 3 Wiki revisions');
  assert(db.prepare("SELECT MIN(revision) AS n FROM wiki_revisions WHERE doc_id = 'doc-a'").get().n === 10, 'revision retention should keep newest Wiki revisions');
  assert(db.prepare("SELECT COUNT(*) AS n FROM wiki_revisions WHERE doc_id = 'raw-a'").get().n === 12, 'raw revision history must remain append-only and bypass retention pruning');
  assert(db.prepare('SELECT COUNT(*) AS n FROM wiki_events').get().n === 2, 'event retention should keep newest minimum rows');
  assert(db.prepare('SELECT COUNT(*) AS n FROM history_threads').get().n === 1, 'history retention should prune old threads');
  assert(db.prepare('SELECT COUNT(*) AS n FROM history_messages WHERE thread_id = ?').get('new-thread').n === 2, 'history message cap should keep latest rows');

  const skipMaintenance = runAppDbMaintenance(dataRoot, config, {
    revisionKeepLatestPerDoc: 3,
    eventRetentionDays: 30,
    eventKeepMin: 2,
    historyRetentionDays: 30,
    historyKeepThreads: 1,
    historyMessagesPerThread: 2,
    vacuum: false
  });
  assert(skipMaintenance.vacuumSkipped === true, 'maintenance should report skipped vacuum when requested');
  assert(!Object.prototype.hasOwnProperty.call(skipMaintenance, 'optimizedFtsTables'),
    'SQLite maintenance should not expose removed Wiki FTS maintenance state');

  closeAppDb(dataRoot, config);
  assert(flushAppDb(dataRoot, config).skipped === 'not_open', 'closed DB should not be reopened by flush');
  const reopened = getAppDb(dataRoot, config);
  assert(reopened.prepare('SELECT value FROM sample WHERE id = ?').get('after').value === 'file',
    'closing and reopening a legacy configuration should keep writes');
  closeAppDb(dataRoot, config);
  console.log(JSON.stringify({ ok: true, mode: dirtyEstimate.mode, flushSkipped: flush.skipped, maintenance }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
