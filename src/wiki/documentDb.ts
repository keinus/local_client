const { getAppDb } = require('../sqliteDb');
const fs = require('node:fs');
const path = require('node:path');
const { isoNow, randomId } = require('./rowValues');

function wikiAssetsDir(dataRoot) {
  return path.join(String(dataRoot || ''), 'wiki_assets');
}

function openWikiDb(dataRoot, config: any = {}) {
  fs.mkdirSync(String(dataRoot || ''), { recursive: true });
  fs.mkdirSync(wikiAssetsDir(dataRoot), { recursive: true });
  return getAppDb(dataRoot, config);
}

function escapeSqlLike(value) {
  return String(value || '').replace(/[!%_]/g, (match) => `!${match}`);
}

// Reuse the fixed SQL in synchronous document writes. Bulk imports otherwise
// compile the same statements tens of thousands of times per connection.
const wikiWriteStatements = new WeakMap<object, Map<string, any>>();

function prepareWikiWriteStatement(db, sql) {
  let statements = wikiWriteStatements.get(db);
  if (!statements) {
    statements = new Map();
    wikiWriteStatements.set(db, statements);
  }
  let statement = statements.get(sql);
  if (!statement) {
    statement = db.prepare(sql);
    statements.set(sql, statement);
  }
  return statement;
}

function getDocByPath(db, docPath) {
  return prepareWikiWriteStatement(db, 'SELECT * FROM wiki_docs WHERE path = ?').get(docPath);
}

function getDocById(db, id) {
  return prepareWikiWriteStatement(db, 'SELECT * FROM wiki_docs WHERE id = ? OR path = ?').get(id, id);
}

function appendEvent(db, eventType, docId, message, meta: any = {}) {
  const now = isoNow();
  const row = {
    id: randomId('event'),
    event_type: eventType,
    doc_id: docId || '',
    message: String(message || ''),
    meta_json: JSON.stringify(meta || {}),
    created_at: now
  };
  prepareWikiWriteStatement(db,
    `INSERT INTO wiki_events(id, event_type, doc_id, message, meta_json, created_at)
     VALUES (@id, @event_type, @doc_id, @message, @meta_json, @created_at)`
  ).run(row);
  return row;
}

function withDb(dataRoot, config, fn) {
  const db = openWikiDb(dataRoot, config);
  return fn(db);
}

module.exports = {
  openWikiDb,
  escapeSqlLike,
  prepareWikiWriteStatement,
  getDocByPath,
  getDocById,
  appendEvent,
  withDb
};
