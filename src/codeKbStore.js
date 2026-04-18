const fs = require('node:fs');
const path = require('node:path');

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
    process.stderr.write(`[codeKbStore] sqlite disabled: ${sqliteState.disableReason}\n`);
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
      CREATE VIRTUAL TABLE IF NOT EXISTS smoke_code_fts USING fts5(
        body,
        tokenize = "unicode61 tokenchars '_-./' remove_diacritics 2"
      );
      INSERT INTO smoke_code_fts(rowid, body) VALUES (1, 'sqlite probe');
    `);
    db.close();
    sqliteState.probeOk = true;
  } catch (err) {
    sqliteState.probeOk = false;
    noteSqliteDisabled(err && err.message ? err.message : err);
  }
  return sqliteState.probeOk;
}

function hasSqliteSupport() {
  const Database = trySqlite();
  return Boolean(Database) && probeSqlite(Database) && !sqliteState.disabled;
}

function getCodeSqliteSupportStatus() {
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

function dbPath(dataRoot, codeKbId) {
  return path.join(dataRoot, 'code_kb', codeKbId, 'index.sqlite');
}

function openDb(dataRoot, codeKbId) {
  const Database = trySqlite();
  if (!Database || !probeSqlite(Database)) return null;
  const file = dbPath(dataRoot, codeKbId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    return new Database(file);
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

function initCodeKbDb(db) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;

    CREATE TABLE IF NOT EXISTS code_files (
      file_id      INTEGER PRIMARY KEY AUTOINCREMENT,
      repo_root    TEXT NOT NULL,
      rel_path     TEXT NOT NULL,
      abs_path     TEXT NOT NULL,
      language     TEXT,
      size_bytes   INTEGER NOT NULL,
      mtime_epoch  INTEGER NOT NULL,
      sha256       TEXT NOT NULL,
      indexed_at   INTEGER NOT NULL,
      UNIQUE(repo_root, rel_path)
    );

    CREATE TABLE IF NOT EXISTS code_chunks (
      chunk_id     INTEGER PRIMARY KEY AUTOINCREMENT,
      file_id      INTEGER NOT NULL REFERENCES code_files(file_id) ON DELETE CASCADE,
      start_line   INTEGER NOT NULL,
      end_line     INTEGER NOT NULL,
      symbols      TEXT,
      content      TEXT NOT NULL,
      retrieval_text TEXT,
      file_summary TEXT,
      content_sha256 TEXT NOT NULL,
      embedding_model_id TEXT,
      embedding_version TEXT,
      embedded_at TEXT,
      contextualization_model_id TEXT,
      contextualization_version TEXT,
      contextualized_at TEXT,
      UNIQUE(file_id, start_line, end_line)
    );

    CREATE INDEX IF NOT EXISTS idx_code_chunks_file ON code_chunks(file_id);

    CREATE VIRTUAL TABLE IF NOT EXISTS code_fts USING fts5(
      path,
      symbols,
      content,
      tokenize = "unicode61 tokenchars '_-./' remove_diacritics 2",
      content = ''
    );

    CREATE VIRTUAL TABLE IF NOT EXISTS code_tri USING fts5(
      path,
      symbols,
      content UNINDEXED,
      tokenize = "trigram case_sensitive 0 remove_diacritics 0",
      content = ''
    );
  `);

  ensureTableColumns(db, 'code_chunks', {
    retrieval_text: 'TEXT',
    file_summary: 'TEXT',
    embedding_model_id: 'TEXT',
    embedding_version: 'TEXT',
    embedded_at: 'TEXT',
    contextualization_model_id: 'TEXT',
    contextualization_version: 'TEXT',
    contextualized_at: 'TEXT'
  });
}

function clearAllCodeData(db) {
  db.exec(`
    INSERT INTO code_fts(code_fts) VALUES('delete-all');
    INSERT INTO code_tri(code_tri) VALUES('delete-all');
    DELETE FROM code_chunks;
    DELETE FROM code_files;
  `);
}

function rebuildIndexForFile(db, fileMeta, chunks) {
  const upsertFile = db.prepare(`
    INSERT INTO code_files(repo_root, rel_path, abs_path, language, size_bytes, mtime_epoch, sha256, indexed_at)
    VALUES(@repo_root, @rel_path, @abs_path, @language, @size_bytes, @mtime_epoch, @sha256, @indexed_at)
    ON CONFLICT(repo_root, rel_path) DO UPDATE SET
      abs_path = excluded.abs_path,
      language = excluded.language,
      size_bytes = excluded.size_bytes,
      mtime_epoch = excluded.mtime_epoch,
      sha256 = excluded.sha256,
      indexed_at = excluded.indexed_at
  `);
  const getFileId = db.prepare('SELECT file_id FROM code_files WHERE repo_root = ? AND rel_path = ?');
  const listChunks = db.prepare(`
    SELECT c.chunk_id, c.symbols, c.content, c.retrieval_text, f.abs_path AS path
    FROM code_chunks c
    JOIN code_files f ON f.file_id = c.file_id
    WHERE c.file_id = ?
  `);
  const delChunk = db.prepare('DELETE FROM code_chunks WHERE chunk_id = ?');
  const delFts = db.prepare(`
    INSERT INTO code_fts(code_fts, rowid, path, symbols, content)
    VALUES('delete', ?, ?, ?, ?)
  `);
  const delTri = db.prepare(`
    INSERT INTO code_tri(code_tri, rowid, path, symbols, content)
    VALUES('delete', ?, ?, ?, ?)
  `);
  const insertChunk = db.prepare(`
    INSERT INTO code_chunks(
      file_id, start_line, end_line, symbols, content, retrieval_text, file_summary, content_sha256,
      embedding_model_id, embedding_version, embedded_at, contextualization_model_id, contextualization_version, contextualized_at
    )
    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertFts = db.prepare('INSERT INTO code_fts(rowid, path, symbols, content) VALUES(?, ?, ?, ?)');
  const insertTri = db.prepare('INSERT INTO code_tri(rowid, path, symbols, content) VALUES(?, ?, ?, ?)');

  const tx = db.transaction(() => {
    upsertFile.run(fileMeta);
    const row = getFileId.get(fileMeta.repo_root, fileMeta.rel_path);
    const fileId = row.file_id;

    const old = listChunks.all(fileId);
    for (const r of old) {
      delFts.run(r.chunk_id, String(r.path || ''), String(r.symbols || ''), String(r.retrieval_text || r.content || ''));
      delTri.run(r.chunk_id, String(r.path || ''), String(r.symbols || ''), String(r.retrieval_text || r.content || ''));
      delChunk.run(r.chunk_id);
    }

    for (const c of chunks) {
      const info = insertChunk.run(
        fileId,
        c.start_line,
        c.end_line,
        c.symbols,
        c.content,
        c.retrieval_text || c.content,
        c.file_summary || '',
        c.content_sha256,
        c.embedding_model_id || '',
        c.embedding_version || '',
        c.embedded_at || '',
        c.contextualization_model_id || '',
        c.contextualization_version || '',
        c.contextualized_at || ''
      );
      const chunkId = Number(info.lastInsertRowid);
      insertFts.run(chunkId, fileMeta.abs_path, c.symbols, c.retrieval_text || c.content);
      insertTri.run(chunkId, fileMeta.abs_path, c.symbols, c.retrieval_text || c.content);
    }
  });

  tx();
}

function listIndexedFiles(db, repoRoot) {
  return db
    .prepare(
      `SELECT file_id, rel_path, abs_path, language, size_bytes, mtime_epoch, sha256
       FROM code_files
       WHERE repo_root = ?`
    )
    .all(repoRoot);
}

function deleteFileIndex(db, fileId) {
  const listChunks = db.prepare(`
    SELECT c.chunk_id, c.symbols, c.content, c.retrieval_text, f.abs_path AS path
    FROM code_chunks c
    JOIN code_files f ON f.file_id = c.file_id
    WHERE c.file_id = ?
  `);
  const delChunk = db.prepare('DELETE FROM code_chunks WHERE chunk_id = ?');
  const delFts = db.prepare(`
    INSERT INTO code_fts(code_fts, rowid, path, symbols, content)
    VALUES('delete', ?, ?, ?, ?)
  `);
  const delTri = db.prepare(`
    INSERT INTO code_tri(code_tri, rowid, path, symbols, content)
    VALUES('delete', ?, ?, ?, ?)
  `);
  const delFile = db.prepare('DELETE FROM code_files WHERE file_id = ?');

  const tx = db.transaction(() => {
    const old = listChunks.all(fileId);
    for (const r of old) {
      delFts.run(r.chunk_id, String(r.path || ''), String(r.symbols || ''), String(r.retrieval_text || r.content || ''));
      delTri.run(r.chunk_id, String(r.path || ''), String(r.symbols || ''), String(r.retrieval_text || r.content || ''));
      delChunk.run(r.chunk_id);
    }
    delFile.run(fileId);
  });
  tx();
}

function exportCodeChunks(db, repoRoot = null) {
  const sql = `
    SELECT
      f.abs_path AS path,
      c.start_line,
      c.end_line,
      f.language,
      c.symbols,
      c.content AS snippet,
      c.retrieval_text,
      c.file_summary,
      c.embedding_model_id,
      c.embedding_version,
      c.contextualization_model_id,
      c.contextualization_version,
      f.repo_root
    FROM code_chunks c
    JOIN code_files f ON f.file_id = c.file_id
    ${repoRoot ? 'WHERE f.repo_root = ?' : ''}
    ORDER BY f.repo_root, f.rel_path, c.start_line
  `;

  return db
    .prepare(sql)
    .all(...(repoRoot ? [repoRoot] : []))
    .map((r) => ({
      path: String(r.path || ''),
      start_line: Number(r.start_line || 1),
      end_line: Number(r.end_line || 1),
      language: String(r.language || 'text'),
      symbols: String(r.symbols || ''),
      snippet: String(r.snippet || ''),
      raw_body_text: String(r.snippet || ''),
      retrieval_text: String(r.retrieval_text || r.snippet || ''),
      file_summary: String(r.file_summary || ''),
      embedding_model_id: String(r.embedding_model_id || ''),
      embedding_version: String(r.embedding_version || ''),
      contextualization_model_id: String(r.contextualization_model_id || ''),
      contextualization_version: String(r.contextualization_version || ''),
      source_type: String(r.repo_root || '').startsWith('manual://') ? 'manual' : 'repo'
    }));
}

function safeMatchQuery(query) {
  const terms = String(query || '')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0)
    .slice(0, 12);
  if (terms.length === 0) return null;
  return terms.map((t) => `"${t.replace(/"/g, '""')}"`).join(' OR ');
}

function queryCodeHits(dataRoot, codeKbId, query, topK) {
  const db = openDb(dataRoot, codeKbId);
  if (!db) return null;

  try {
    initCodeKbDb(db);
    const match = safeMatchQuery(query);
    if (!match) return [];

    const kwRows = db
      .prepare(
        `SELECT rowid AS chunk_id, bm25(code_fts, 2.0, 6.0, 1.0) AS rank
         FROM code_fts
         WHERE code_fts MATCH ?
         ORDER BY rank
         LIMIT 50`
      )
      .all(match);

    let triRows = [];
    if (String(query || '').length >= 3) {
      triRows = db
        .prepare(
          `SELECT rowid AS chunk_id, bm25(code_tri, 2.0, 6.0) AS rank
           FROM code_tri
           WHERE code_tri MATCH ?
           ORDER BY rank
           LIMIT 50`
        )
        .all(match);
    }

    const scores = new Map();
    const rrfK = 60;
    const wKw = 1.0;
    const wTri = 0.7;

    kwRows.forEach((row, i) => {
      const prev = scores.get(row.chunk_id) || 0;
      scores.set(row.chunk_id, prev + wKw / (rrfK + (i + 1)));
    });
    triRows.forEach((row, i) => {
      const prev = scores.get(row.chunk_id) || 0;
      scores.set(row.chunk_id, prev + wTri / (rrfK + (i + 1)));
    });

    const ranked = [...scores.entries()]
      .map(([chunk_id, score]) => ({ chunk_id, score }))
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);

    const getChunk = db.prepare(`
      SELECT
        c.chunk_id,
        f.abs_path,
        c.start_line,
        c.end_line,
        f.language,
        c.content,
        c.symbols,
        c.retrieval_text
      FROM code_chunks c
      JOIN code_files f ON f.file_id = c.file_id
      WHERE c.chunk_id = ?
    `);

    return ranked
      .map((r) => {
        const row = getChunk.get(r.chunk_id);
        if (!row) return null;
        return {
          path: row.abs_path,
          start_line: Number(row.start_line || 1),
          end_line: Number(row.end_line || 1),
          language: String(row.language || 'text'),
          snippet: String(row.content || ''),
          symbols: String(row.symbols || ''),
          retrieval_text: String(row.retrieval_text || row.content || ''),
          score: Number(r.score)
        };
      })
      .filter(Boolean);
  } finally {
    db.close();
  }
}

module.exports = {
  hasSqliteSupport,
  getCodeSqliteSupportStatus,
  openDb,
  initCodeKbDb,
  clearAllCodeData,
  rebuildIndexForFile,
  listIndexedFiles,
  deleteFileIndex,
  exportCodeChunks,
  queryCodeHits,
  dbPath
};
