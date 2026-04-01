const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { ensureKbSeed } = require('./ragRetrievers');
const { normalizeError } = require('./errors');
const {
  openDb,
  initCodeKbDb,
  rebuildIndexForFile,
  hasSqliteSupport,
  listIndexedFiles,
  deleteFileIndex,
  exportCodeChunks
} = require('./codeKbStore');

const INCLUDE_EXT = new Set([
  '.py', '.js', '.ts', '.java', '.kt', '.go', '.rs', '.cpp', '.c', '.h', '.cs', '.sql', '.yaml', '.yml', '.toml',
  '.json', '.xml', '.ini', '.sh', '.ps1', '.bat', '.cmd', '.md'
]);

const EXCLUDE_DIR = new Set(['.git', 'node_modules', 'dist', 'build', 'target', 'out', 'venv', '.venv', '__pycache__']);

function detectLanguage(ext) {
  const map = {
    '.js': 'javascript',
    '.ts': 'typescript',
    '.py': 'python',
    '.go': 'go',
    '.rs': 'rust',
    '.java': 'java',
    '.kt': 'kotlin',
    '.sql': 'sql',
    '.md': 'markdown'
  };
  return map[ext] || 'text';
}

function extractSymbols(text) {
  const m = String(text || '').match(/[A-Za-z_][A-Za-z0-9_]{1,63}/g);
  if (!m) return '';
  return m.slice(0, 200).join(' ');
}

function sha256(text) {
  return crypto.createHash('sha256').update(String(text || '')).digest('hex');
}

function chunkLines(lines, target = 120, overlap = 20) {
  const chunks = [];
  let start = 0;
  while (start < lines.length) {
    const end = Math.min(lines.length, start + target);
    chunks.push({ start: start + 1, end, text: lines.slice(start, end).join('\n') });
    if (end >= lines.length) break;
    start = Math.max(0, end - overlap);
  }
  return chunks;
}

function walkFiles(root, out = []) {
  const entries = fs.readdirSync(root, { withFileTypes: true });
  for (const ent of entries) {
    const full = path.join(root, ent.name);
    if (ent.isDirectory()) {
      if (EXCLUDE_DIR.has(ent.name)) continue;
      walkFiles(full, out);
      continue;
    }
    if (!ent.isFile()) continue;
    const ext = path.extname(ent.name).toLowerCase();
    if (!INCLUDE_EXT.has(ext)) continue;
    const stat = fs.statSync(full);
    if (stat.size > 2 * 1024 * 1024) continue;
    out.push(full);
  }
  return out;
}

function normalizeRepoRoot(repoRoot) {
  return path.resolve(repoRoot);
}

function buildChunkRowsFromText(text) {
  const lines = String(text || '').split('\n');
  const symbols = extractSymbols(text);
  return chunkLines(lines).map((c) => ({
    start_line: c.start,
    end_line: c.end,
    symbols,
    content: c.text.slice(0, 8000),
    content_sha256: sha256(c.text)
  }));
}

function writeCodeChunksSnapshot(dataRoot, codeKbId, rows) {
  const dir = path.join(dataRoot, 'code_kb', codeKbId);
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, 'chunks.json');
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(rows, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function chunksPath(dataRoot, codeKbId) {
  return path.join(dataRoot, 'code_kb', codeKbId, 'chunks.json');
}

function manifestPath(dataRoot, codeKbId) {
  return path.join(dataRoot, 'code_kb', codeKbId, 'index-manifest.json');
}

function loadJsonArray(filePath) {
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadManifest(filePath) {
  if (!fs.existsSync(filePath)) return { repos: {} };
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : { repos: {} };
  } catch {
    return { repos: {} };
  }
}

function saveManifest(filePath, manifest) {
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(manifest, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function belongsToRepo(absPath, repoRootAbs) {
  const full = path.resolve(absPath);
  if (full === repoRootAbs) return true;
  return full.startsWith(`${repoRootAbs}${path.sep}`);
}

function isRepoOwnedRow(row, repoRootAbs) {
  return String(row?.source_type || '') !== 'manual' && belongsToRepo(String(row?.path || ''), repoRootAbs);
}

function indexRepoWithoutSqlite({ dataRoot, codeKbId, repoRoot, onStatus, shouldCancel, fullReindex }) {
  const repoRootAbs = normalizeRepoRoot(repoRoot);
  const files = walkFiles(repoRootAbs);
  const chunkFile = chunksPath(dataRoot, codeKbId);
  const manFile = manifestPath(dataRoot, codeKbId);

  const existingRows = fullReindex ? [] : loadJsonArray(chunkFile);
  const manifest = fullReindex ? { repos: {} } : loadManifest(manFile);
  const repoState = manifest.repos[repoRootAbs] || { files: {} };
  const prevFiles = repoState.files || {};

  const targetExisting = [];
  const nonTargetExisting = [];
  for (const row of existingRows) {
    if (isRepoOwnedRow(row, repoRootAbs)) targetExisting.push(row);
    else nonTargetExisting.push(row);
  }

  const existingByPath = new Map();
  for (const row of targetExisting) {
    const key = String(row.path || '');
    const arr = existingByPath.get(key) || [];
    arr.push(row);
    existingByPath.set(key, arr);
  }

  const nextTargetRows = [];
  const nextFiles = {};
  const seenRel = new Set();
  let indexedNew = 0;
  let indexedChanged = 0;
  let unchanged = 0;

  for (const fullPath of files) {
    if (shouldCancel()) throw new Error('job_canceled');
    onStatus('hashing');
    const rel = path.relative(repoRootAbs, fullPath);
    seenRel.add(rel);
    const st = fs.statSync(fullPath);
    const text = fs.readFileSync(fullPath, 'utf8');
    const fileSha = sha256(text);
    const ext = path.extname(fullPath).toLowerCase();
    const language = detectLanguage(ext);
    const prev = prevFiles[rel];
    const same = Boolean(prev && String(prev.sha256) === fileSha);

    nextFiles[rel] = {
      abs_path: fullPath,
      language,
      size_bytes: st.size,
      mtime_epoch: Math.floor(st.mtimeMs),
      sha256: fileSha,
      indexed_at: Date.now()
    };

    if (same && existingByPath.has(fullPath)) {
      unchanged += 1;
      nextTargetRows.push(...existingByPath.get(fullPath));
      continue;
    }

    onStatus('chunking');
    const chunkRows = buildChunkRowsFromText(text);
    for (const chunk of chunkRows) {
      nextTargetRows.push({
        path: fullPath,
        start_line: chunk.start_line,
        end_line: chunk.end_line,
        language,
        symbols: chunk.symbols,
        snippet: chunk.content,
        source_type: 'repo'
      });
    }
    if (prev) indexedChanged += 1;
    else indexedNew += 1;
  }

  let deleted = 0;
  for (const rel of Object.keys(prevFiles)) {
    if (!seenRel.has(rel)) deleted += 1;
  }

  nextTargetRows.sort((a, b) => {
    const p = String(a.path || '').localeCompare(String(b.path || ''));
    if (p !== 0) return p;
    return Number(a.start_line || 1) - Number(b.start_line || 1);
  });
  const merged = [...nonTargetExisting, ...nextTargetRows];
  writeCodeChunksSnapshot(dataRoot, codeKbId, merged);

  manifest.repos[repoRootAbs] = { files: nextFiles, updated_at: Date.now() };
  saveManifest(manFile, manifest);

  return {
    files: files.length,
    chunks: nextTargetRows.length,
    sqlite_index: false,
    indexed_new: indexedNew,
    indexed_changed: indexedChanged,
    deleted,
    unchanged
  };
}

function indexRepoWithSqlite({ dataRoot, codeKbId, repoRoot, onStatus, shouldCancel, fullReindex }) {
  const db = openDb(dataRoot, codeKbId);
  if (!db) {
    return indexRepoWithoutSqlite({ dataRoot, codeKbId, repoRoot, onStatus, shouldCancel, fullReindex });
  }

  try {
    const repoRootAbs = normalizeRepoRoot(repoRoot);
    const manFile = manifestPath(dataRoot, codeKbId);
    const manifest = loadManifest(manFile);
    onStatus('diffing');
    initCodeKbDb(db);
    const existingSnapshot = loadJsonArray(chunksPath(dataRoot, codeKbId));
    if (fullReindex) {
      const existingTarget = listIndexedFiles(db, repoRootAbs);
      for (const row of existingTarget) {
        deleteFileIndex(db, Number(row.file_id));
      }
    }
    const files = walkFiles(repoRootAbs);
    const existing = listIndexedFiles(db, repoRootAbs);
    const existingMap = new Map(existing.map((r) => [String(r.rel_path), r]));
    const seenRel = new Set();
    const nextFiles = {};

    let indexedNew = 0;
    let indexedChanged = 0;
    let unchanged = 0;

    for (const fullPath of files) {
      if (shouldCancel()) throw new Error('job_canceled');
      onStatus('hashing');
      const rel = path.relative(repoRootAbs, fullPath);
      seenRel.add(rel);
      const st = fs.statSync(fullPath);
      const text = fs.readFileSync(fullPath, 'utf8');
      const fileSha = sha256(text);
      const prev = existingMap.get(rel);
      const ext = path.extname(fullPath).toLowerCase();
      const language = detectLanguage(ext);
      nextFiles[rel] = {
        abs_path: fullPath,
        language,
        size_bytes: st.size,
        mtime_epoch: Math.floor(st.mtimeMs),
        sha256: fileSha,
        indexed_at: Date.now()
      };
      if (prev && String(prev.sha256) === fileSha) {
        unchanged += 1;
        continue;
      }

      onStatus('chunking');
      const chunkRows = buildChunkRowsFromText(text);

      onStatus('upserting');
      rebuildIndexForFile(
        db,
        {
          repo_root: repoRootAbs,
          rel_path: rel,
          abs_path: fullPath,
          language,
          size_bytes: st.size,
          mtime_epoch: Math.floor(st.mtimeMs),
          sha256: fileSha,
          indexed_at: Date.now()
        },
        chunkRows
      );
      if (prev) indexedChanged += 1;
      else indexedNew += 1;
    }

    onStatus('deleting');
    let deleted = 0;
    for (const row of existing) {
      if (shouldCancel()) throw new Error('job_canceled');
      const rel = String(row.rel_path || '');
      if (seenRel.has(rel)) continue;
      deleteFileIndex(db, Number(row.file_id));
      deleted += 1;
    }

    onStatus('snapshot');
    const targetSnapshot = exportCodeChunks(db, repoRootAbs);
    const manualRows = existingSnapshot.filter((row) => String(row?.source_type || '') === 'manual');
    const snapshot = [...manualRows, ...exportCodeChunks(db).filter((row) => String(row?.source_type || '') !== 'manual')];
    writeCodeChunksSnapshot(dataRoot, codeKbId, snapshot);
    manifest.repos[repoRootAbs] = { files: nextFiles, updated_at: Date.now() };
    saveManifest(manFile, manifest);

    return {
      files: files.length,
      chunks: targetSnapshot.length,
      sqlite_index: true,
      indexed_new: indexedNew,
      indexed_changed: indexedChanged,
      deleted,
      unchanged
    };
  } finally {
    db.close();
  }
}

function indexRepo({ dataRoot, codeKbId, repoRoot, onStatus = () => {}, shouldCancel = () => false }) {
  const fullReindex = Boolean(arguments[0]?.fullReindex);
  if (shouldCancel()) throw new Error('job_canceled');
  onStatus('scanning');
  ensureKbSeed(dataRoot, 'default', codeKbId);

  if (!hasSqliteSupport()) {
    return indexRepoWithoutSqlite({ dataRoot, codeKbId, repoRoot, onStatus, shouldCancel, fullReindex });
  }
  return indexRepoWithSqlite({ dataRoot, codeKbId, repoRoot, onStatus, shouldCancel, fullReindex });
}

module.exports = {
  indexRepo,
  indexRepoResult: (args) => {
    try {
      return { ok: true, value: indexRepo(args) };
    } catch (err) {
      return { ok: false, error: normalizeError(err, 'code_index_failed') };
    }
  }
};
