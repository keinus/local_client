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
  deleteFileIndex
} = require('./codeKbStore');
const { buildSemanticCodeChunks } = require('./codeChunker');
const { contextualizeCodeRows } = require('./contextualizer');
const { embedDocuments, tokenize, truncateTokens, MAX_TOKENS } = require('./embedder');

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

function sha256(text) {
  return crypto.createHash('sha256').update(String(text || '')).digest('hex');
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

async function buildChunkRowsFromText({ dataRoot, codeKbId, repoRoot, fullPath, relPath, language, text, ragConfig, upstreamConfig }) {
  const chunked = buildSemanticCodeChunks(text, { language });
  const baseRows = chunked.rows.map((row) => ({
    ...row,
    path: fullPath,
    repo_rel_path: relPath,
    language,
    raw_body_text: String(row.raw_body_text || row.snippet || ''),
    content: String(row.raw_body_text || row.snippet || '').slice(0, 12000),
    content_sha256: String(row.content_sha256 || sha256(row.raw_body_text || row.snippet || ''))
  }));

  const contextualized = await contextualizeCodeRows({
    dataRoot,
    codeKbId,
    repoRoot,
    filePath: fullPath,
    relPath,
    language,
    fileSummary: chunked.fileSummary,
    rows: baseRows,
    ragConfig,
    upstreamConfig
  });

  const preparedInputs = contextualized.rows.map((row) => {
    const tokens = tokenize(String(row.retrieval_text || row.content || ''));
    return truncateTokens(tokens, MAX_TOKENS).join(' ');
  });
  const { provider, vectors } = await embedDocuments(preparedInputs, { ragConfig, upstreamConfig });
  const embeddedAt = new Date().toISOString();

  return contextualized.rows.map((row, index) => ({
    ...row,
    text: preparedInputs[index],
    vector: Array.isArray(vectors[index]) ? vectors[index] : [],
    embedding_model_id: provider.modelId,
    embedding_version: provider.version,
    embedded_at: embeddedAt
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

function fileStateMatches(prev, fileSha, ragConfig = {}) {
  if (!prev) return false;
  if (String(prev.sha256 || '') !== String(fileSha || '')) return false;
  const expectedEmbeddingModel = String(ragConfig?.embeddingModel || '').trim();
  const expectedEmbeddingVersion = String(ragConfig?.embeddingVersion || '').trim();
  const expectedContextModel = String(ragConfig?.contextualizationModel || '').trim();
  const expectedContextVersion = String(ragConfig?.contextualizationVersion || '').trim();

  if (expectedEmbeddingModel && String(prev.embedding_model_id || '') !== expectedEmbeddingModel) return false;
  if (expectedEmbeddingVersion && String(prev.embedding_version || '') !== expectedEmbeddingVersion) return false;
  if (expectedContextModel && String(prev.contextualization_model_id || '') !== expectedContextModel) return false;
  if (expectedContextVersion && String(prev.contextualization_version || '') !== expectedContextVersion) return false;
  return true;
}

async function indexRepoWithoutSqlite({ dataRoot, codeKbId, repoRoot, onStatus, shouldCancel, fullReindex, ragConfig, upstreamConfig }) {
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
    const same = fileStateMatches(prev, fileSha, ragConfig);

    nextFiles[rel] = {
      abs_path: fullPath,
      language,
      size_bytes: st.size,
      mtime_epoch: Math.floor(st.mtimeMs),
      sha256: fileSha,
      indexed_at: Date.now(),
      embedding_model_id: String(ragConfig?.embeddingModel || ''),
      embedding_version: String(ragConfig?.embeddingVersion || ''),
      contextualization_model_id: String(ragConfig?.contextualizationModel || ''),
      contextualization_version: String(ragConfig?.contextualizationVersion || '')
    };

    if (same && existingByPath.has(fullPath)) {
      unchanged += 1;
      nextTargetRows.push(...existingByPath.get(fullPath));
      continue;
    }

    onStatus('chunking');
    const chunkRows = await buildChunkRowsFromText({
      dataRoot,
      codeKbId,
      repoRoot: repoRootAbs,
      fullPath,
      relPath: rel,
      language,
      text,
      ragConfig,
      upstreamConfig
    });
    for (const chunk of chunkRows) {
      nextTargetRows.push({
        path: fullPath,
        repo_rel_path: rel,
        start_line: chunk.start_line,
        end_line: chunk.end_line,
        language,
        symbols: chunk.symbols,
        snippet: chunk.content,
        raw_body_text: chunk.raw_body_text,
        retrieval_text: chunk.retrieval_text,
        file_summary: chunk.file_summary,
        vector: chunk.vector,
        embedding_model_id: chunk.embedding_model_id,
        embedding_version: chunk.embedding_version,
        embedded_at: chunk.embedded_at,
        contextualization_model_id: chunk.contextualization_model_id,
        contextualization_version: chunk.contextualization_version,
        contextualized_at: chunk.contextualized_at,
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

async function indexRepoWithSqlite({ dataRoot, codeKbId, repoRoot, onStatus, shouldCancel, fullReindex, ragConfig, upstreamConfig }) {
  const db = openDb(dataRoot, codeKbId);
  if (!db) {
    return indexRepoWithoutSqlite({ dataRoot, codeKbId, repoRoot, onStatus, shouldCancel, fullReindex, ragConfig, upstreamConfig });
  }

  try {
    const repoRootAbs = normalizeRepoRoot(repoRoot);
    const manFile = manifestPath(dataRoot, codeKbId);
    const manifest = loadManifest(manFile);
    onStatus('diffing');
    initCodeKbDb(db);
    const existingSnapshot = loadJsonArray(chunksPath(dataRoot, codeKbId));
    const targetExisting = [];
    const nonTargetExisting = [];
    for (const row of existingSnapshot) {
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
    const nextTargetRows = [];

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
        indexed_at: Date.now(),
        embedding_model_id: String(ragConfig?.embeddingModel || ''),
        embedding_version: String(ragConfig?.embeddingVersion || ''),
        contextualization_model_id: String(ragConfig?.contextualizationModel || ''),
        contextualization_version: String(ragConfig?.contextualizationVersion || '')
      };
      if (fileStateMatches(prev, fileSha, ragConfig) && existingByPath.has(fullPath)) {
        unchanged += 1;
        nextTargetRows.push(...existingByPath.get(fullPath));
        continue;
      }

      onStatus('chunking');
      const chunkRows = await buildChunkRowsFromText({
        dataRoot,
        codeKbId,
        repoRoot: repoRootAbs,
        fullPath,
        relPath: rel,
        language,
        text,
        ragConfig,
        upstreamConfig
      });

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
      for (const chunk of chunkRows) {
        nextTargetRows.push({
          path: fullPath,
          repo_rel_path: rel,
          start_line: chunk.start_line,
          end_line: chunk.end_line,
          language,
          symbols: chunk.symbols,
          snippet: chunk.content,
          raw_body_text: chunk.raw_body_text,
          retrieval_text: chunk.retrieval_text,
          file_summary: chunk.file_summary,
          vector: chunk.vector,
          embedding_model_id: chunk.embedding_model_id,
          embedding_version: chunk.embedding_version,
          embedded_at: chunk.embedded_at,
          contextualization_model_id: chunk.contextualization_model_id,
          contextualization_version: chunk.contextualization_version,
          contextualized_at: chunk.contextualized_at,
          source_type: 'repo'
        });
      }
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
    nextTargetRows.sort((a, b) => {
      const p = String(a.path || '').localeCompare(String(b.path || ''));
      if (p !== 0) return p;
      return Number(a.start_line || 1) - Number(b.start_line || 1);
    });
    const snapshot = [...nonTargetExisting, ...nextTargetRows];
    writeCodeChunksSnapshot(dataRoot, codeKbId, snapshot);
    manifest.repos[repoRootAbs] = { files: nextFiles, updated_at: Date.now() };
    saveManifest(manFile, manifest);

    return {
      files: files.length,
      chunks: nextTargetRows.length,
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

async function indexRepo({ dataRoot, codeKbId, repoRoot, onStatus = () => {}, shouldCancel = () => false, ragConfig, upstreamConfig }) {
  const fullReindex = Boolean(arguments[0]?.fullReindex);
  if (shouldCancel()) throw new Error('job_canceled');
  onStatus('scanning');
  ensureKbSeed(dataRoot, 'default', codeKbId);

  if (!hasSqliteSupport()) {
    return indexRepoWithoutSqlite({ dataRoot, codeKbId, repoRoot, onStatus, shouldCancel, fullReindex, ragConfig, upstreamConfig });
  }
  return indexRepoWithSqlite({ dataRoot, codeKbId, repoRoot, onStatus, shouldCancel, fullReindex, ragConfig, upstreamConfig });
}

module.exports = {
  indexRepo,
  indexRepoResult: async (args) => {
    try {
      return { ok: true, value: await indexRepo(args) };
    } catch (err) {
      return { ok: false, error: normalizeError(err, 'code_index_failed') };
    }
  }
};
