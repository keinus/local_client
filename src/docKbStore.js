const fs = require('node:fs');
const path = require('node:path');

function escapeSqlString(value) {
  return String(value || '').replace(/'/g, "''");
}

function escapeRegExp(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compactWhitespace(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function queryTerms(query) {
  return String(query || '')
    .split(/\s+/)
    .map((token) => token.trim())
    .filter(Boolean)
    .slice(0, 12);
}

function buildKeywordExcerpt(text, query, maxChars = 240) {
  const source = compactWhitespace(text);
  if (!source) return '';

  const terms = queryTerms(query);
  let start = 0;
  let matchLength = 0;
  const lower = source.toLowerCase();

  for (const term of terms) {
    const idx = lower.indexOf(term.toLowerCase());
    if (idx >= 0) {
      start = Math.max(0, idx - 48);
      matchLength = term.length;
      break;
    }
  }

  const end = Math.min(source.length, Math.max(start + maxChars, start + matchLength));
  let excerpt = source.slice(start, end).trim();
  if (start > 0) excerpt = `... ${excerpt}`;
  if (end < source.length) excerpt = `${excerpt} ...`;

  for (const term of terms) {
    const re = new RegExp(`(${escapeRegExp(term)})`, 'ig');
    excerpt = excerpt.replace(re, '[$1]');
  }

  return excerpt;
}

function docKbDir(dataRoot, kbId) {
  return path.join(dataRoot, 'doc_kb', kbId);
}

function docLanceDir(dataRoot, kbId) {
  return path.join(docKbDir(dataRoot, kbId), 'lancedb');
}

function docSqlitePath(dataRoot, kbId) {
  return path.join(docKbDir(dataRoot, kbId), 'index.sqlite');
}

const sqliteState = {
  moduleTried: false,
  module: null,
  probeTried: false,
  probeOk: false,
  disabled: false,
  disableReason: '',
  loggedDisabled: false
};

function normalizeSqliteDisableReason(reason) {
  const raw = String(reason || 'unknown');
  if (/did not self-register|NODE_MODULE_VERSION|compiled against/i.test(raw)) {
    return 'better-sqlite3 ABI mismatch under Electron. Run `npm run rebuild:native`.';
  }
  return raw;
}

function noteSqliteDisabled(reason) {
  sqliteState.disabled = true;
  sqliteState.disableReason = normalizeSqliteDisableReason(reason);
  if (!sqliteState.loggedDisabled) {
    sqliteState.loggedDisabled = true;
    process.stderr.write(`[docKbStore] sqlite disabled: ${sqliteState.disableReason}\n`);
  }
}

function trySqlite() {
  if (sqliteState.disabled) return null;
  if (sqliteState.moduleTried) return sqliteState.module;
  sqliteState.moduleTried = true;
  try {
    sqliteState.module = require('better-sqlite3');
  } catch (err) {
    sqliteState.module = null;
    noteSqliteDisabled(err && err.message ? err.message : err);
  }
  return sqliteState.module;
}

function probeSqlite(Database) {
  if (sqliteState.disabled) return false;
  if (sqliteState.probeTried) return sqliteState.probeOk;
  sqliteState.probeTried = true;
  try {
    const db = new Database(':memory:');
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS smoke_doc_fts USING fts5(
        body,
        tokenize = "unicode61 tokenchars '_-./' remove_diacritics 2"
      );
      INSERT INTO smoke_doc_fts(rowid, body) VALUES (1, 'sqlite probe');
    `);
    db.close();
    sqliteState.probeOk = true;
  } catch (err) {
    sqliteState.probeOk = false;
    noteSqliteDisabled(err && err.message ? err.message : err);
  }
  return sqliteState.probeOk;
}

function hasDocSqliteSupport() {
  const Database = trySqlite();
  return Boolean(Database) && probeSqlite(Database) && !sqliteState.disabled;
}

function getDocSqliteSupportStatus() {
  const Database = trySqlite();
  return {
    ok: Boolean(Database) && probeSqlite(Database) && !sqliteState.disabled,
    runtime: process.versions?.electron ? 'electron' : 'node',
    moduleTried: Boolean(sqliteState.moduleTried),
    moduleLoaded: Boolean(sqliteState.module),
    probeTried: Boolean(sqliteState.probeTried),
    probeOk: Boolean(sqliteState.probeOk),
    disabled: Boolean(sqliteState.disabled),
    reason: String(sqliteState.disableReason || '')
  };
}

function openDocSqliteDb(dataRoot, kbId) {
  const Database = trySqlite();
  if (!Database || !probeSqlite(Database)) return null;
  const filePath = docSqlitePath(dataRoot, kbId);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  try {
    return new Database(filePath);
  } catch (err) {
    noteSqliteDisabled(err && err.message ? err.message : err);
    return null;
  }
}

function ensureTableColumns(db, tableName, definitions) {
  const existing = new Set(
    db
      .prepare(`PRAGMA table_info(${tableName})`)
      .all()
      .map((row) => String(row?.name || ''))
  );
  for (const [name, sqlType] of Object.entries(definitions || {})) {
    if (existing.has(name)) continue;
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${name} ${sqlType}`);
  }
}

function initDocSqliteDb(db) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;

    CREATE TABLE IF NOT EXISTS doc_parents (
      parent_id      TEXT PRIMARY KEY,
      kb_id          TEXT NOT NULL,
      doc_id         TEXT NOT NULL,
      source_uri     TEXT NOT NULL,
      source_type    TEXT,
      title          TEXT,
      headings       TEXT,
      section_path   TEXT,
      sequence_no    INTEGER NOT NULL,
      start_offset   INTEGER NOT NULL,
      end_offset     INTEGER NOT NULL,
      start_line     INTEGER,
      end_line       INTEGER,
      page_no        INTEGER,
      body           TEXT NOT NULL,
      contextual_text TEXT NOT NULL,
      excerpt        TEXT,
      hash           TEXT NOT NULL,
      embedding_model_id TEXT,
      embedding_version TEXT,
      embedded_at    TEXT,
      contextualization_model_id TEXT,
      contextualization_version TEXT,
      contextualized_at TEXT
    );

    CREATE TABLE IF NOT EXISTS doc_chunks (
      row_id         INTEGER PRIMARY KEY AUTOINCREMENT,
      child_id       TEXT NOT NULL UNIQUE,
      kb_id          TEXT NOT NULL,
      doc_id         TEXT NOT NULL,
      parent_id      TEXT NOT NULL,
      source_uri     TEXT NOT NULL,
      source_type    TEXT,
      title          TEXT,
      headings       TEXT,
      section_path   TEXT,
      sequence_no    INTEGER NOT NULL,
      start_offset   INTEGER NOT NULL,
      end_offset     INTEGER NOT NULL,
      start_line     INTEGER,
      end_line       INTEGER,
      page_no        INTEGER,
      prev_chunk_id  TEXT,
      next_chunk_id  TEXT,
      body           TEXT NOT NULL,
      contextual_text TEXT NOT NULL,
      excerpt        TEXT,
      token_count    INTEGER NOT NULL,
      hash           TEXT NOT NULL,
      embedding_model_id TEXT,
      embedding_version TEXT,
      embedded_at    TEXT,
      contextualization_model_id TEXT,
      contextualization_version TEXT,
      contextualized_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_doc_chunks_source_uri ON doc_chunks(source_uri);
    CREATE INDEX IF NOT EXISTS idx_doc_chunks_parent_id ON doc_chunks(parent_id);
    CREATE INDEX IF NOT EXISTS idx_doc_chunks_sequence ON doc_chunks(sequence_no);
    CREATE INDEX IF NOT EXISTS idx_doc_parents_source_uri ON doc_parents(source_uri);

    CREATE VIRTUAL TABLE IF NOT EXISTS doc_fts USING fts5(
      title,
      headings,
      body,
      tokenize = "unicode61 tokenchars '_-./' remove_diacritics 2",
      content = ''
    );
  `);

  ensureTableColumns(db, 'doc_parents', {
    start_line: 'INTEGER',
    end_line: 'INTEGER',
    embedding_model_id: 'TEXT',
    embedding_version: 'TEXT',
    embedded_at: 'TEXT',
    contextualization_model_id: 'TEXT',
    contextualization_version: 'TEXT',
    contextualized_at: 'TEXT'
  });

  ensureTableColumns(db, 'doc_chunks', {
    start_line: 'INTEGER',
    end_line: 'INTEGER',
    embedding_model_id: 'TEXT',
    embedding_version: 'TEXT',
    embedded_at: 'TEXT',
    contextualization_model_id: 'TEXT',
    contextualization_version: 'TEXT',
    contextualized_at: 'TEXT'
  });
}

function clearAllDocData(db) {
  db.exec(`
    INSERT INTO doc_fts(doc_fts) VALUES('delete-all');
    DELETE FROM doc_chunks;
    DELETE FROM doc_parents;
  `);
}

function deleteSourceFromDocSqlite(db, sourceUri) {
  const listRows = db.prepare(`
    SELECT row_id, title, headings, contextual_text
    FROM doc_chunks
    WHERE source_uri = ?
  `);
  const delFts = db.prepare(`
    INSERT INTO doc_fts(doc_fts, rowid, title, headings, body)
    VALUES('delete', ?, ?, ?, ?)
  `);
  const delChunks = db.prepare('DELETE FROM doc_chunks WHERE source_uri = ?');
  const delParents = db.prepare('DELETE FROM doc_parents WHERE source_uri = ?');

  const tx = db.transaction(() => {
    const rows = listRows.all(sourceUri);
    for (const row of rows) {
      delFts.run(Number(row.row_id), String(row.title || ''), String(row.headings || ''), String(row.contextual_text || ''));
    }
    delChunks.run(sourceUri);
    delParents.run(sourceUri);
  });

  tx();
}

function insertDocSource(db, parentRows, childRows) {
  const insertParent = db.prepare(`
    INSERT INTO doc_parents(
      parent_id, kb_id, doc_id, source_uri, source_type, title, headings, section_path,
      sequence_no, start_offset, end_offset, start_line, end_line, page_no, body, contextual_text, excerpt, hash,
      embedding_model_id, embedding_version, embedded_at, contextualization_model_id, contextualization_version, contextualized_at
    ) VALUES(
      @parent_id, @kb_id, @doc_id, @source_uri, @source_type, @title, @headings_text, @section_path,
      @sequence_no, @start_offset, @end_offset, @start_line, @end_line, @page_no, @raw_body_text, @retrieval_text, @excerpt, @hash,
      @embedding_model_id, @embedding_version, @embedded_at, @contextualization_model_id, @contextualization_version, @contextualized_at
    )
  `);
  const insertChunk = db.prepare(`
    INSERT INTO doc_chunks(
      child_id, kb_id, doc_id, parent_id, source_uri, source_type, title, headings, section_path,
      sequence_no, start_offset, end_offset, start_line, end_line, page_no, prev_chunk_id, next_chunk_id, body,
      contextual_text, excerpt, token_count, hash, embedding_model_id, embedding_version, embedded_at,
      contextualization_model_id, contextualization_version, contextualized_at
    ) VALUES(
      @chunk_id, @kb_id, @doc_id, @parent_id, @source_uri, @source_type, @title, @headings_text, @section_path,
      @sequence_no, @start_offset, @end_offset, @start_line, @end_line, @page_no, @prev_chunk_id, @next_chunk_id, @raw_body_text,
      @retrieval_text, @excerpt, @token_count, @hash, @embedding_model_id, @embedding_version, @embedded_at,
      @contextualization_model_id, @contextualization_version, @contextualized_at
    )
  `);
  const insertFts = db.prepare(`
    INSERT INTO doc_fts(rowid, title, headings, body)
    VALUES(?, ?, ?, ?)
  `);

  const tx = db.transaction(() => {
    for (const row of parentRows) {
      insertParent.run(row);
    }
    for (const row of childRows) {
      const info = insertChunk.run(row);
      insertFts.run(
        Number(info.lastInsertRowid),
        String(row.title || ''),
        String(row.headings_text || ''),
        String(row.retrieval_text || row.contextual_text || row.body_text || '')
      );
    }
  });

  tx();
}

function tryLoadLanceModule() {
  const candidates = ['@lancedb/lancedb', 'vectordb'];
  const errors = [];
  for (const name of candidates) {
    try {
      // eslint-disable-next-line import/no-dynamic-require, global-require
      const mod = require(name);
      const connect = mod?.connect || mod?.default?.connect;
      if (typeof connect === 'function') {
        return { loaded: { name, mod, connect }, errors };
      }
      errors.push(`${name}: connect export missing`);
    } catch (err) {
      const message = err && err.message ? err.message : String(err);
      errors.push(`${name}: ${message}`);
    }
  }
  return { loaded: null, errors };
}

function getLanceSupportStatus() {
  const result = tryLoadLanceModule();
  if (result.loaded) {
    return {
      ok: true,
      loadedName: result.loaded.name,
      errors: []
    };
  }
  return {
    ok: false,
    loadedName: null,
    errors: result.errors
  };
}

function getLoadedLanceOrNull() {
  const result = tryLoadLanceModule();
  if (result.loaded) {
    return result.loaded;
  }
  return null;
}

function normalizeDocStoreMode(raw) {
  const v = String(raw || 'lancedb_prefer').toLowerCase();
  if (v === 'lancedb_required' || v === 'lancedb_prefer' || v === 'json_only') return v;
  return 'lancedb_prefer';
}

function hasLanceSupport() {
  return getLanceSupportStatus().ok;
}

async function openLanceDb(dataRoot, kbId, options = {}) {
  const mode = normalizeDocStoreMode(options.mode);
  const loaded = getLoadedLanceOrNull();
  if (!loaded) {
    if (mode === 'lancedb_required') {
      const status = getLanceSupportStatus();
      const detail = status.errors.slice(0, 3).join(' | ');
      throw new Error(detail ? `lancedb_not_installed: ${detail}` : 'lancedb_not_installed');
    }
    return null;
  }
  const dir = docLanceDir(dataRoot, kbId);
  fs.mkdirSync(dir, { recursive: true });
  const db = await loaded.connect(dir);
  return { db, loaded };
}

async function getOrCreateTable(db, tableName, seedRows) {
  const names = (await db.tableNames()) || [];
  if (names.includes(tableName)) {
    return db.openTable(tableName);
  }
  const rows =
    Array.isArray(seedRows) && seedRows.length > 0
      ? seedRows
      : [{ kb_id: '__seed__', source_uri: '__seed__', chunk_id: '__seed__', text: '', vector: [] }];
  const table = await db.createTable(tableName, rows);
  if (rows[0]?.kb_id === '__seed__') {
    await table.delete("kb_id = '__seed__'");
  }
  return table;
}

async function upsertDocChunks(dataRoot, kbId, sourceUri, childRows, parentRows, options = {}) {
  const mode = normalizeDocStoreMode(options.mode);
  let denseStore = 'json';
  let sparseStore = 'json';

  if (mode !== 'json_only') {
    const opened = await openLanceDb(dataRoot, kbId, { mode });
    if (opened) {
      try {
        const table = await getOrCreateTable(opened.db, 'doc_chunks', childRows);
        const where = `kb_id = '${escapeSqlString(kbId)}' AND source_uri = '${escapeSqlString(sourceUri)}'`;
        if (typeof table.delete === 'function') {
          await table.delete(where);
        }
        if (childRows.length > 0 && typeof table.add === 'function') {
          await table.add(childRows);
        }
        denseStore = 'lancedb';
      } catch (err) {
        if (mode === 'lancedb_required') throw err;
      }
    }
  }

  if (mode !== 'json_only') {
    const db = openDocSqliteDb(dataRoot, kbId);
    if (db) {
      try {
        initDocSqliteDb(db);
        deleteSourceFromDocSqlite(db, sourceUri);
        if (parentRows.length > 0 || childRows.length > 0) {
          insertDocSource(db, parentRows, childRows);
        }
        sparseStore = 'sqlite';
      } finally {
        db.close();
      }
    }
  }

  return {
    store: denseStore,
    dense_store: denseStore,
    sparse_store: sparseStore,
    upserted: childRows.length
  };
}

async function queryDenseDocHits(dataRoot, kbId, queryVector, topK, options = {}) {
  const mode = normalizeDocStoreMode(options.mode);
  if (mode === 'json_only') return null;
  const opened = await openLanceDb(dataRoot, kbId, { mode });
  if (!opened) return null;
  try {
    const names = (await opened.db.tableNames()) || [];
    if (!names.includes('doc_chunks')) return [];
    const table = await opened.db.openTable('doc_chunks');
    let search = table.search(queryVector);
    if (search && typeof search.distanceType === 'function') {
      search = search.distanceType('dot');
    }
    if (search && typeof search.where === 'function') {
      search = search.where(`kb_id = '${escapeSqlString(kbId)}'`);
    }
    if (search && typeof search.limit === 'function') {
      search = search.limit(topK);
    }
    const rows = search && typeof search.toArray === 'function' ? await search.toArray() : [];
    return rows.map((row, index) => ({
      chunk_id: String(row.chunk_id || ''),
      parent_id: String(row.parent_id || ''),
      source_uri: String(row.source_uri || ''),
      title: String(row.title || ''),
      section_path: String(row.section_path || row.headings_text || ''),
      headings_text: String(row.headings_text || row.section_path || ''),
      body_text: String(row.body_text || row.text || ''),
      raw_body_text: String(row.raw_body_text || row.body_text || row.text || ''),
      retrieval_text: String(row.retrieval_text || row.contextual_text || row.text || ''),
      contextual_text: String(row.retrieval_text || row.contextual_text || row.text || ''),
      excerpt: String(row.excerpt || ''),
      prev_chunk_id: row.prev_chunk_id == null ? null : String(row.prev_chunk_id),
      next_chunk_id: row.next_chunk_id == null ? null : String(row.next_chunk_id),
      start_line: Number(row.start_line || 0),
      end_line: Number(row.end_line || 0),
      embedding_model_id: String(row.embedding_model_id || ''),
      embedding_version: String(row.embedding_version || ''),
      contextualization_model_id: String(row.contextualization_model_id || ''),
      contextualization_version: String(row.contextualization_version || ''),
      rank: index + 1,
      raw_score: Number(row._distance != null ? row._distance : 0)
    }));
  } catch (err) {
    if (mode === 'lancedb_required') throw err;
    return null;
  }
}

function safeMatchQuery(query) {
  const terms = queryTerms(query);
  if (terms.length === 0) return null;
  return terms.map((token) => `"${token.replace(/"/g, '""')}"`).join(' OR ');
}

function querySparseDocHits(dataRoot, kbId, query, topK, options = {}) {
  const mode = normalizeDocStoreMode(options.mode);
  if (mode === 'json_only') return null;
  const db = openDocSqliteDb(dataRoot, kbId);
  if (!db) return null;
  try {
    initDocSqliteDb(db);
    const match = safeMatchQuery(query);
    if (!match) return [];

    const ranked = db
      .prepare(
        `SELECT
           rowid AS row_id,
           bm25(doc_fts, 8.0, 4.0, 1.0) AS rank,
           snippet(doc_fts, 2, '[', ']', ' ... ', 18) AS excerpt
         FROM doc_fts
         WHERE doc_fts MATCH ?
         ORDER BY rank
         LIMIT ?`
      )
      .all(match, topK);

    const getChunk = db.prepare(`
      SELECT
        child_id,
        parent_id,
        source_uri,
        title,
        section_path,
        headings,
        body,
        contextual_text,
        start_line,
        end_line,
        excerpt,
        prev_chunk_id,
        next_chunk_id
      FROM doc_chunks
      WHERE row_id = ?
    `);

    return ranked
      .map((row, index) => {
        const chunk = getChunk.get(Number(row.row_id));
        if (!chunk) return null;
        const excerpt =
          String(row.excerpt || '').trim() ||
          buildKeywordExcerpt(chunk.body, query) ||
          String(chunk.excerpt || '').trim() ||
          String(chunk.body || '').slice(0, 240);
        return {
          chunk_id: String(chunk.child_id || ''),
          parent_id: String(chunk.parent_id || ''),
          source_uri: String(chunk.source_uri || ''),
          title: String(chunk.title || ''),
          section_path: String(chunk.section_path || chunk.headings || ''),
          headings_text: String(chunk.headings || chunk.section_path || ''),
        body_text: String(chunk.body || ''),
        raw_body_text: String(chunk.body || ''),
        retrieval_text: String(chunk.contextual_text || chunk.body || ''),
        contextual_text: String(chunk.contextual_text || chunk.body || ''),
        excerpt,
        prev_chunk_id: chunk.prev_chunk_id == null ? null : String(chunk.prev_chunk_id),
        next_chunk_id: chunk.next_chunk_id == null ? null : String(chunk.next_chunk_id),
        start_line: Number(chunk.start_line || 0),
        end_line: Number(chunk.end_line || 0),
        rank: index + 1,
        raw_score: Number(row.rank || 0)
      };
      })
      .filter(Boolean);
  } finally {
    db.close();
  }
}

async function removeDocSource(dataRoot, kbId, sourceUri, options = {}) {
  const mode = normalizeDocStoreMode(options.mode);
  if (mode !== 'json_only') {
    const opened = await openLanceDb(dataRoot, kbId, { mode });
    if (opened) {
      try {
        const names = (await opened.db.tableNames()) || [];
        if (names.includes('doc_chunks')) {
          const table = await opened.db.openTable('doc_chunks');
          if (table && typeof table.delete === 'function') {
            await table.delete(
              `kb_id = '${escapeSqlString(kbId)}' AND source_uri = '${escapeSqlString(sourceUri)}'`
            );
          }
        }
      } catch (err) {
        if (mode === 'lancedb_required') throw err;
      }
    }
  }

  if (mode !== 'json_only') {
    const db = openDocSqliteDb(dataRoot, kbId);
    if (db) {
      try {
        initDocSqliteDb(db);
        deleteSourceFromDocSqlite(db, sourceUri);
      } finally {
        db.close();
      }
    }
  }
}

module.exports = {
  normalizeDocStoreMode,
  hasLanceSupport,
  getLanceSupportStatus,
  hasDocSqliteSupport,
  getDocSqliteSupportStatus,
  docSqlitePath,
  initDocSqliteDb,
  clearAllDocData,
  upsertDocChunks,
  removeDocSource,
  queryDenseDocHits,
  querySparseDocHits
};
