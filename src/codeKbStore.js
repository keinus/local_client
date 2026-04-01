const fs = require('node:fs');
const path = require('node:path');

const sqliteState = {
  moduleTried: false,
  module: null,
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

function hasSqliteSupport() {
  return Boolean(trySqlite()) && !sqliteState.disabled;
}

function dbPath(dataRoot, codeKbId) {
  return path.join(dataRoot, 'code_kb', codeKbId, 'index.sqlite');
}

function openDb(dataRoot, codeKbId) {
  const Database = trySqlite();
  if (!Database) return null;
  const file = dbPath(dataRoot, codeKbId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    return new Database(file);
  } catch (err) {
    noteSqliteDisabled(err && err.message ? err.message : err);
    return null;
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
      content_sha256 TEXT NOT NULL,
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
    SELECT c.chunk_id, c.symbols, c.content, f.abs_path AS path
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
    INSERT INTO code_chunks(file_id, start_line, end_line, symbols, content, content_sha256)
    VALUES(?, ?, ?, ?, ?, ?)
  `);
  const insertFts = db.prepare('INSERT INTO code_fts(rowid, path, symbols, content) VALUES(?, ?, ?, ?)');
  const insertTri = db.prepare('INSERT INTO code_tri(rowid, path, symbols, content) VALUES(?, ?, ?, ?)');

  const tx = db.transaction(() => {
    upsertFile.run(fileMeta);
    const row = getFileId.get(fileMeta.repo_root, fileMeta.rel_path);
    const fileId = row.file_id;

    const old = listChunks.all(fileId);
    for (const r of old) {
      delFts.run(r.chunk_id, String(r.path || ''), String(r.symbols || ''), String(r.content || ''));
      delTri.run(r.chunk_id, String(r.path || ''), String(r.symbols || ''), String(r.content || ''));
      delChunk.run(r.chunk_id);
    }

    for (const c of chunks) {
      const info = insertChunk.run(fileId, c.start_line, c.end_line, c.symbols, c.content, c.content_sha256);
      const chunkId = Number(info.lastInsertRowid);
      insertFts.run(chunkId, fileMeta.abs_path, c.symbols, c.content);
      insertTri.run(chunkId, fileMeta.abs_path, c.symbols, c.content);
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
    SELECT c.chunk_id, c.symbols, c.content, f.abs_path AS path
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
      delFts.run(r.chunk_id, String(r.path || ''), String(r.symbols || ''), String(r.content || ''));
      delTri.run(r.chunk_id, String(r.path || ''), String(r.symbols || ''), String(r.content || ''));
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
        c.content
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
