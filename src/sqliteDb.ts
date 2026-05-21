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
const WRITE_SQL_RE = /^\s*(?:INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER|VACUUM|REINDEX|ANALYZE)\b/i;

function asObject(value): any {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function normalizeDbConfig(config: any = {}) {
  const raw = { databaseFile: DEFAULT_APP_DATABASE_FILE, ...asObject(config.wiki || config) };
  const mode = String(raw.databaseMode || raw.sqliteMode || raw.mode || 'file').trim().toLowerCase();
  return {
    ...raw,
    databaseFile: raw.databaseFile || DEFAULT_APP_DATABASE_FILE,
    databaseMode: mode === 'memory' || mode === 'in_memory' ? 'memory' : 'file',
    flushOnClose: raw.flushOnClose !== false && raw.databaseFlushOnClose !== false
  };
}

function appDbPath(dataRoot, config: any = {}) {
  const cfg = normalizeDbConfig(config);
  return path.join(String(dataRoot || ''), cfg.databaseFile || DEFAULT_APP_DATABASE_FILE);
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

function applyPragmas(db, mode = 'file') {
  if (mode !== 'memory') {
    db.pragma('journal_mode = WAL');
  }
  db.pragma('foreign_keys = ON');
  if (mode === 'memory') return;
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

function markRecordDirty(record) {
  if (!record || record.mode !== 'memory') return;
  record.dirty = true;
  record.generation += 1;
}

function instrumentDb(record) {
  const db = record.db;
  if (db.__localRagInstrumented) return db;
  const originalExec = db.exec.bind(db);
  const originalPrepare = db.prepare.bind(db);
  db.exec = (sql) => {
    const out = originalExec(sql);
    if (WRITE_SQL_RE.test(String(sql || ''))) markRecordDirty(record);
    return out;
  };
  db.prepare = (sql) => {
    const stmt = originalPrepare(sql);
    if (!WRITE_SQL_RE.test(String(sql || ''))) return stmt;
    const originalRun = stmt.run.bind(stmt);
    stmt.run = (...args) => {
      const out = originalRun(...args);
      markRecordDirty(record);
      return out;
    };
    return stmt;
  };
  Object.defineProperty(db, '__localRagInstrumented', {
    value: true,
    enumerable: false
  });
  return db;
}

function checkpointFileDb(filePath) {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).size <= 0) return;
  const resolved = path.resolve(filePath);
  for (const existing of dbCache.values()) {
    if (existing?.open && existing.mode === 'file' && path.resolve(existing.filePath) === resolved) {
      try {
        existing.db.pragma('wal_checkpoint(TRUNCATE)');
      } catch {
        // Best effort: a later read can still use the main DB file if it is already complete.
      }
      return;
    }
  }
  const db = new Database(filePath);
  try {
    db.pragma('wal_checkpoint(TRUNCATE)');
  } catch {
    // Best effort: if the file is not in WAL mode, reading the main DB is enough.
  } finally {
    db.close();
  }
}

function openDatabase(filePath, cfg) {
  if (cfg.databaseMode !== 'memory') {
    return { db: new Database(filePath), loadedBytes: 0 };
  }
  if (fs.existsSync(filePath) && fs.statSync(filePath).size > 0) {
    checkpointFileDb(filePath);
    const image = fs.readFileSync(filePath);
    // Serialized in-memory databases cannot reopen a WAL-mode image. The
    // checkpoint above makes the main file complete, and these header bytes
    // switch the deserialized copy back to rollback-journal semantics.
    if (image.length > 20 && image.subarray(0, 16).toString('ascii') === 'SQLite format 3\0') {
      image[18] = 1;
      image[19] = 1;
    }
    return { db: new Database(image), loadedBytes: image.length };
  }
  return { db: new Database(':memory:'), loadedBytes: 0 };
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
  const { db, loadedBytes } = openDatabase(filePath, cfg);
  const record = {
    db,
    open: true,
    filePath,
    mode: cfg.databaseMode,
    dirty: false,
    generation: 0,
    loadedBytes,
    lastFlushedAt: 0,
    initializers: new Set(),
    initializerRuns: 0
  };
  applyPragmas(db, cfg.databaseMode);
  instrumentDb(record);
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

function estimateResidentBytes(activeBytes, mode) {
  if (mode !== 'memory') return activeBytes;
  return Math.ceil(activeBytes * 1.3);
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
  const estimatedResidentBytes = estimateResidentBytes(stats.activeBytes, cfg.databaseMode);
  return {
    mode: cfg.databaseMode,
    filePath,
    open: Boolean(existing?.open),
    dirty: Boolean(existing?.dirty),
    generation: Number(existing?.generation || 0),
    loadedBytes: Number(existing?.loadedBytes || 0),
    ...stats,
    estimatedResidentBytes,
    peakLoadBytes: cfg.databaseMode === 'memory' ? estimatedResidentBytes + stats.fileBytes : estimatedResidentBytes,
    peakFlushBytes: cfg.databaseMode === 'memory' ? estimatedResidentBytes + stats.fileBytes : estimatedResidentBytes
  };
}

function sqlStringLiteral(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function vacuumIntoFile(db, filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.rmSync(tmpPath, { force: true });
  try {
    db.exec(`VACUUM INTO ${sqlStringLiteral(tmpPath)}`);
    fs.renameSync(tmpPath, filePath);
    return fs.statSync(filePath).size;
  } catch (err) {
    fs.rmSync(tmpPath, { force: true });
    throw err;
  }
}

function flushAppDb(dataRoot, config: any = {}, options: any = {}) {
  const cfg = normalizeDbConfig(config);
  const key = appDbCacheKey(dataRoot, cfg);
  const existing = dbCache.get(key);
  if (!existing?.open) {
    return { ok: true, skipped: 'not_open', bytes: 0, filePath: appDbPath(dataRoot, cfg) };
  }
  if (existing.mode !== 'memory') {
    return { ok: true, skipped: 'file_mode', bytes: 0, filePath: existing.filePath };
  }
  if (!existing.dirty && !options.force) {
    return { ok: true, skipped: 'clean', bytes: 0, filePath: existing.filePath };
  }
  const bytes = vacuumIntoFile(existing.db, existing.filePath);
  existing.dirty = false;
  existing.loadedBytes = bytes;
  existing.lastFlushedAt = Date.now();
  return {
    ok: true,
    bytes,
    filePath: existing.filePath,
    generation: existing.generation
  };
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
  db.prepare(
    `DELETE FROM wiki_revisions
     WHERE id IN (
       SELECT id
       FROM (
         SELECT id,
                ROW_NUMBER() OVER (
                  PARTITION BY doc_id
                  ORDER BY revision DESC, created_at DESC
                ) AS rn
         FROM wiki_revisions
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

function optimizeFts(db) {
  // optimizeFts is only called from explicit maintenance, never from ordinary write paths.
  let optimized = 0;
  for (const tableName of ['wiki_docs_fts', 'wiki_docs_trigram_fts']) {
    if (!tableExists(db, tableName)) continue;
    try {
      db.prepare(`INSERT INTO ${tableName}(${tableName}) VALUES ('optimize')`).run();
      optimized += 1;
    } catch {
      // FTS optimize is best-effort and should not block retention cleanup.
    }
  }
  return optimized;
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
  const optimizedFtsTables = options.optimizeFts === false ? 0 : optimizeFts(db);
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
    optimizedFtsTables,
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
  if (cfg.flushOnClose) flushAppDb(dataRoot, cfg);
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
      if (existing.mode === 'memory') flushAppDb(path.dirname(existing.filePath), { databaseFile: path.basename(existing.filePath), databaseMode: 'memory' });
    } catch {
      // Flushing during teardown is best-effort; still try to close handles below.
    }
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
