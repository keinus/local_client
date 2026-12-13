const fs = require('node:fs');
const path = require('node:path');

let Database = null;
let sqliteLoadError = null;
try {
  Database = require('better-sqlite3');
} catch (err) {
  sqliteLoadError = err;
}

const DEFAULT_APP_DATABASE_FILE = 'llm_wiki.sqlite';
const dbCache = new Map();
const appDbInitializers = new Map();

function asObject(value): any {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function normalizeDbConfig(config: any = {}) {
  const raw = { databaseFile: DEFAULT_APP_DATABASE_FILE, ...asObject(config.wiki || config) };
  return {
    ...raw,
    databaseFile: raw.databaseFile || DEFAULT_APP_DATABASE_FILE,
    databaseMode: 'file'
  };
}

function appDbPath(dataRoot, config: any = {}) {
  const cfg = normalizeDbConfig(config);
  const root = path.resolve(String(dataRoot || ''));
  const databaseFile = String(cfg.databaseFile || DEFAULT_APP_DATABASE_FILE).trim();
  const target = path.resolve(root, databaseFile);
  if (!databaseFile || path.dirname(target) !== root) {
    throw new Error('sqlite_database_path_unsafe');
  }
  return target;
}

function assertSqliteAvailable(label = 'sqlite') {
  if (!Database) {
    const detail = sqliteLoadError && sqliteLoadError.message ? `:${sqliteLoadError.message}` : '';
    throw new Error(`${label}_sqlite_unavailable${detail}`);
  }
}

function appDbCacheKey(dataRoot, config: any = {}) {
  const cfg = normalizeDbConfig(config);
  return `${path.resolve(appDbPath(dataRoot, cfg))}::${cfg.databaseMode}`;
}

function runInitializer(record, name, fn) {
  if (!record?.open || record.initializers.has(name)) return false;
  fn(record.db, {
    filePath: record.filePath,
    mode: record.mode
  });
  record.initializers.add(name);
  record.initializerRuns += 1;
  return true;
}

function runInitializers(record) {
  for (const [name, fn] of appDbInitializers.entries()) {
    runInitializer(record, name, fn);
  }
}

function registerAppDbInitializer(name, fn) {
  const key = String(name || '').trim();
  if (!key) throw new Error('sqlite_initializer_name_required');
  if (typeof fn !== 'function') throw new Error('sqlite_initializer_fn_required');
  appDbInitializers.set(key, fn);
  for (const record of dbCache.values()) {
    runInitializer(record, key, fn);
  }
  return true;
}

function applyPragmas(db) {
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');
  db.pragma('temp_store = MEMORY');
  db.pragma('cache_size = -65536');
  try {
    db.pragma('mmap_size = 268435456');
  } catch {
    // mmap is an optimization only; keep running if the platform rejects it.
  }
}

function getAppDb(dataRoot, config: any = {}) {
  assertSqliteAvailable();
  fs.mkdirSync(String(dataRoot || ''), { recursive: true });
  const cfg = normalizeDbConfig(config);
  const filePath = appDbPath(dataRoot, cfg);
  const key = appDbCacheKey(dataRoot, cfg);
  const existing = dbCache.get(key);
  if (existing?.open) {
    runInitializers(existing);
    return existing.db;
  }
  const db = new Database(filePath);
  const record = {
    db,
    open: true,
    filePath,
    mode: cfg.databaseMode,
    initializers: new Set(),
    initializerRuns: 0
  };
  applyPragmas(db);
  dbCache.set(key, record);
  runInitializers(record);
  return record.db;
}

function initializeAppDb(dataRoot, config: any = {}) {
  return getAppDb(dataRoot, config);
}

function withAppDb(dataRoot, config, fn) {
  return fn(getAppDb(dataRoot, config));
}

function getAppDbInitializationInfo(dataRoot, config: any = {}) {
  const cfg = normalizeDbConfig(config);
  const key = appDbCacheKey(dataRoot, cfg);
  const existing = dbCache.get(key);
  return {
    open: Boolean(existing?.open),
    filePath: existing?.filePath || appDbPath(dataRoot, cfg),
    mode: existing?.mode || cfg.databaseMode,
    initializers: Array.from(existing?.initializers || []),
    initializerRuns: Number(existing?.initializerRuns || 0),
    registeredInitializers: Array.from(appDbInitializers.keys())
  };
}

function pageStats(db) {
  const pageCount = Number(db.pragma('page_count', { simple: true }) || 0);
  const pageSize = Number(db.pragma('page_size', { simple: true }) || 4096);
  const freelistCount = Number(db.pragma('freelist_count', { simple: true }) || 0);
  const fileBytes = pageCount * pageSize;
  const activeBytes = Math.max(0, pageCount - freelistCount) * pageSize;
  return { pageCount, pageSize, freelistCount, fileBytes, activeBytes };
}

function estimateAppDbMemory(dataRoot, config: any = {}) {
  const cfg = normalizeDbConfig(config);
  const filePath = appDbPath(dataRoot, cfg);
  const key = appDbCacheKey(dataRoot, cfg);
  const existing = dbCache.get(key);
  let stats;
  if (existing?.open) {
    stats = pageStats(existing.db);
  } else if (fs.existsSync(filePath) && fs.statSync(filePath).size > 0) {
    assertSqliteAvailable();
    const db = new Database(filePath, { readonly: true });
    try {
      stats = pageStats(db);
    } finally {
      db.close();
    }
  } else {
    stats = { pageCount: 0, pageSize: 4096, freelistCount: 0, fileBytes: 0, activeBytes: 0 };
  }
  const estimatedResidentBytes = stats.activeBytes;
  return {
    mode: cfg.databaseMode,
    filePath,
    open: Boolean(existing?.open),
    // Retain the database:meta response shape for older clients.
    dirty: false,
    generation: 0,
    loadedBytes: 0,
    ...stats,
    estimatedResidentBytes,
    peakLoadBytes: estimatedResidentBytes,
    peakFlushBytes: estimatedResidentBytes
  };
}

function flushAppDb(dataRoot, config: any = {}) {
  const filePath = appDbPath(dataRoot, config);
  const skipped = dbCache.get(appDbCacheKey(dataRoot, config))?.open ? 'file_mode' : 'not_open';
  return { ok: true, skipped, bytes: 0, filePath };
}

function tableExists(db, tableName) {
  const row = db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type IN ('table', 'view') AND name = ?").get(tableName);
  return Boolean(row?.ok);
}

function countRows(db, tableName) {
  if (!tableExists(db, tableName)) return 0;
  return Number(db.prepare(`SELECT COUNT(*) AS n FROM ${tableName}`).get().n || 0);
}

function deleteOldWikiRevisions(db, keepLatestPerDoc) {
  if (!tableExists(db, 'wiki_revisions')) return 0;
  if (!Number.isFinite(keepLatestPerDoc) || keepLatestPerDoc < 1) return 0;
  const before = countRows(db, 'wiki_revisions');
  const hasWikiDocs = tableExists(db, 'wiki_docs');
  db.prepare(
    `DELETE FROM wiki_revisions
     WHERE id IN (
       SELECT id
       FROM (
         SELECT r.id,
                ROW_NUMBER() OVER (
                  PARTITION BY r.doc_id
                  ORDER BY r.revision DESC, r.created_at DESC
                ) AS rn
         FROM wiki_revisions r
         ${hasWikiDocs ? "LEFT JOIN wiki_docs d ON d.id = r.doc_id WHERE COALESCE(d.layer, '') != 'raw'" : ''}
       )
       WHERE rn > ?
     )`
  ).run(Math.floor(keepLatestPerDoc));
  return before - countRows(db, 'wiki_revisions');
}

function deleteOldWikiEvents(db, nowMs, retentionDays, keepMin) {
  if (!tableExists(db, 'wiki_events')) return 0;
  if (!Number.isFinite(retentionDays) || retentionDays < 1) return 0;
  const before = countRows(db, 'wiki_events');
  const cutoff = new Date(nowMs - Math.floor(retentionDays) * 24 * 60 * 60 * 1000).toISOString();
  db.prepare(
    `DELETE FROM wiki_events
     WHERE id IN (
       SELECT id
       FROM (
         SELECT id,
                ROW_NUMBER() OVER (ORDER BY created_at DESC, id DESC) AS rn
         FROM wiki_events
       )
       WHERE rn > ? AND created_at < ?
     )`
  ).run(Math.max(0, Math.floor(keepMin || 0)), cutoff);
  return before - countRows(db, 'wiki_events');
}

function deleteOldHistory(db, nowMs, retentionDays, keepThreads, messagesPerThread) {
  if (!tableExists(db, 'history_threads')) {
    return { deletedHistoryThreads: 0, deletedHistoryMessages: 0 };
  }
  const beforeThreads = countRows(db, 'history_threads');
  const beforeMessages = countRows(db, 'history_messages');
  if (Number.isFinite(retentionDays) && retentionDays >= 1 && Number.isFinite(keepThreads) && keepThreads >= 0) {
    const cutoffMs = nowMs - Math.floor(retentionDays) * 24 * 60 * 60 * 1000;
    db.prepare(
      `DELETE FROM history_threads
       WHERE thread_id IN (
         SELECT thread_id
         FROM (
           SELECT thread_id,
                  ROW_NUMBER() OVER (ORDER BY updated_at DESC, thread_id DESC) AS rn,
                  updated_at
           FROM history_threads
         )
         WHERE rn > ? AND updated_at < ?
       )`
    ).run(Math.floor(keepThreads), cutoffMs);
  }
  if (tableExists(db, 'history_messages') && Number.isFinite(messagesPerThread) && messagesPerThread >= 1) {
    db.prepare(
      `DELETE FROM history_messages
       WHERE message_id IN (
         SELECT message_id
         FROM (
           SELECT message_id,
                  ROW_NUMBER() OVER (
                    PARTITION BY thread_id
                    ORDER BY created_at DESC, message_id DESC
                  ) AS rn
           FROM history_messages
         )
         WHERE rn > ?
       )`
    ).run(Math.floor(messagesPerThread));
  }
  return {
    deletedHistoryThreads: beforeThreads - countRows(db, 'history_threads'),
    deletedHistoryMessages: beforeMessages - countRows(db, 'history_messages')
  };
}

function runAppDbMaintenance(dataRoot, config: any = {}, options: any = {}) {
  const cfg = normalizeDbConfig(config);
  const db = getAppDb(dataRoot, config);
  const nowMs = Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : Date.now();
  const revisionKeepLatestPerDoc = Number(options.revisionKeepLatestPerDoc ?? options.revisionKeepLatest ?? cfg.databaseRevisionKeepLatestPerDoc ?? 10);
  const eventRetentionDays = Number(options.eventRetentionDays ?? cfg.databaseEventRetentionDays ?? 30);
  const eventKeepMin = Number(options.eventKeepMin ?? cfg.databaseEventKeepMin ?? 1000);
  const historyRetentionDays = Number(options.historyRetentionDays ?? cfg.databaseHistoryRetentionDays ?? 180);
  const historyKeepThreads = Number(options.historyKeepThreads ?? cfg.databaseHistoryKeepThreads ?? 500);
  const historyMessagesPerThread = Number(options.historyMessagesPerThread ?? cfg.databaseHistoryMessagesPerThread ?? 500);
  const tx = db.transaction(() => {
    const deletedRevisions = deleteOldWikiRevisions(db, revisionKeepLatestPerDoc);
    const deletedEvents = deleteOldWikiEvents(db, nowMs, eventRetentionDays, eventKeepMin);
    const history = deleteOldHistory(db, nowMs, historyRetentionDays, historyKeepThreads, historyMessagesPerThread);
    return { deletedRevisions, deletedEvents, ...history };
  });
  const out = tx();
  let vacuumed = false;
  if (options.vacuum !== false) {
    try {
      db.exec('VACUUM');
      vacuumed = true;
    } catch {
      // VACUUM can fail when a caller holds a statement open; cleanup still succeeded.
    }
  }
  return {
    ok: true,
    ...out,
    vacuumed,
    vacuumSkipped: options.vacuum === false,
    estimate: estimateAppDbMemory(dataRoot, config)
  };
}

function closeAppDb(dataRoot, config: any = {}) {
  const cfg = normalizeDbConfig(config);
  const key = appDbCacheKey(dataRoot, cfg);
  const existing = dbCache.get(key);
  if (!existing) return false;
  existing.open = false;
  try {
    existing.db.close();
  } finally {
    dbCache.delete(key);
  }
  return true;
}

function closeAllAppDbs() {
  for (const [key, existing] of Array.from(dbCache.entries())) {
    try {
      existing.open = false;
      existing.db.close();
    } catch {
      // Closing during process teardown should be best-effort.
    } finally {
      dbCache.delete(key);
    }
  }
}

module.exports = {
  DEFAULT_APP_DATABASE_FILE,
  appDbPath,
  assertSqliteAvailable,
  estimateAppDbMemory,
  flushAppDb,
  getAppDb,
  getAppDbInitializationInfo,
  initializeAppDb,
  registerAppDbInitializer,
  runAppDbMaintenance,
  withAppDb,
  closeAppDb,
  closeAllAppDbs
};
