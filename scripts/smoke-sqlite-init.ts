/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  closeAppDb,
  getAppDb,
  getAppDbInitializationInfo,
  initializeAppDb,
  registerAppDbInitializer
} = require('../src/sqliteDb');
const { createHistoryStore } = require('../src/historyStore');
const { initWiki } = require('../src/wikiStore');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-sqlite-init-'));
  const config = {
    wiki: {
      databaseMode: 'memory'
    }
  };
  let smokeInitCalls = 0;
  registerAppDbInitializer('smoke_sqlite_init', (db) => {
    smokeInitCalls += 1;
    db.exec('CREATE TABLE IF NOT EXISTS smoke_sqlite_init(id TEXT PRIMARY KEY)');
  });

  const first = initializeAppDb(dataRoot, config);
  const second = getAppDb(dataRoot, config);
  assert(first === second, 'initializeAppDb and getAppDb should return the same shared connection');
  assert(smokeInitCalls === 1, `custom initializer should run once, got ${smokeInitCalls}`);

  createHistoryStore(dataRoot, config);
  initWiki(dataRoot, config);
  getAppDb(dataRoot, config);

  const info = getAppDbInitializationInfo(dataRoot, config);
  assert(info.open === true, 'db should be open');
  assert(info.mode === 'memory', `db mode mismatch ${info.mode}`);
  assert(info.initializers.includes('history'), `history initializer should be centralized: ${info.initializers.join(',')}`);
  assert(info.initializers.includes('wiki'), `wiki initializer should be centralized: ${info.initializers.join(',')}`);
  assert(info.initializers.includes('smoke_sqlite_init'), 'custom initializer should be tracked');
  assert(smokeInitCalls === 1, `custom initializer should still be once after module use, got ${smokeInitCalls}`);
  assert(first.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'history_messages'").get(), 'history schema missing');
  assert(first.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'wiki_docs'").get(), 'wiki schema missing');
  assert(first.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'smoke_sqlite_init'").get(), 'custom schema missing');

  closeAppDb(dataRoot, config);
  console.log(JSON.stringify({ ok: true, initializers: info.initializers, initializerRuns: info.initializerRuns }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
