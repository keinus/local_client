const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { ensureKbSeed, replaceDocChunksBySource, replaceDocParentsBySource } = require('./ragRetrievers');
const { ingestText, ingestFile, ingestUrl } = require('./docIngest');
const { removeDocSource } = require('./docKbStore');
const { openDb, initCodeKbDb, rebuildIndexForFile, listIndexedFiles, deleteFileIndex } = require('./codeKbStore');
const { contextualizeCodeRows } = require('./contextualizer');
const { embedDocuments, tokenize, truncateTokens, MAX_TOKENS } = require('./embedder');
const { buildFileSummary } = require('./codeChunker');
const { resolveKnowledgeModelExpectations } = require('./ragOptions');
const { readDocAnalysisMetadata } = require('./docAnalysisStore');

function loadJsonArray(filePath) {
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadJsonObject(filePath, fallback = {}) {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, value) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function docChunksPath(dataRoot, kbId) {
  return path.join(dataRoot, 'doc_kb', kbId, 'chunks.json');
}

function docParentsPath(dataRoot, kbId) {
  return path.join(dataRoot, 'doc_kb', kbId, 'parents.json');
}

function codeChunksPath(dataRoot, codeKbId) {
  return path.join(dataRoot, 'code_kb', codeKbId, 'chunks.json');
}

function codeManifestPath(dataRoot, codeKbId) {
  return path.join(dataRoot, 'code_kb', codeKbId, 'index-manifest.json');
}

function normalizeTags(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => String(item || '').trim())
    .filter(Boolean)
    .slice(0, 32);
}

function compactWhitespace(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function toEpochMs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const parsed = Date.parse(String(value || ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

function toIsoString(value) {
  const ms = toEpochMs(value);
  return ms > 0 ? new Date(ms).toISOString() : '';
}

function contentPreview(text, maxChars = 420) {
  const normalized = compactWhitespace(text);
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, Math.max(0, maxChars - 3))}...`;
}

function firstMismatch(rows, field, expectedValue) {
  return (Array.isArray(rows) ? rows : []).find((row) => String(row?.[field] || '') !== String(expectedValue || '')) || null;
}

function buildReindexStatus(rows, ragConfig, strategy) {
  const expected = resolveKnowledgeModelExpectations(ragConfig || {});
  const sampleRows = Array.isArray(rows) ? rows.filter(Boolean) : [];
  const reasons = [];
  if (!sampleRows.length) {
    return {
      reindex_required: false,
      index_stale_reason: '',
      reindex_strategy: strategy,
      expected_embedding_model_id: expected.embedding_model_id,
      expected_embedding_version: expected.embedding_version,
      expected_contextualization_model_id: expected.contextualization_model_id,
      expected_contextualization_version: expected.contextualization_version
    };
  }

  const embedModelMismatch = firstMismatch(sampleRows, 'embedding_model_id', expected.embedding_model_id);
  const embedVersionMismatch = firstMismatch(sampleRows, 'embedding_version', expected.embedding_version);
  const contextModelMismatch = firstMismatch(sampleRows, 'contextualization_model_id', expected.contextualization_model_id);
  const contextVersionMismatch = firstMismatch(sampleRows, 'contextualization_version', expected.contextualization_version);

  if (embedModelMismatch) {
    reasons.push(
      `embedding model ${String(embedModelMismatch.embedding_model_id || '-')} -> ${String(expected.embedding_model_id || '-')}`
    );
  }
  if (embedVersionMismatch) {
    reasons.push(
      `embedding version ${String(embedVersionMismatch.embedding_version || '-')} -> ${String(expected.embedding_version || '-')}`
    );
  }
  if (contextModelMismatch) {
    reasons.push(
      `contextualization model ${String(contextModelMismatch.contextualization_model_id || '-')} -> ${String(expected.contextualization_model_id || '-')}`
    );
  }
  if (contextVersionMismatch) {
    reasons.push(
      `contextualization version ${String(contextVersionMismatch.contextualization_version || '-')} -> ${String(expected.contextualization_version || '-')}`
    );
  }

  return {
    reindex_required: reasons.length > 0,
    index_stale_reason: reasons.join('; '),
    reindex_strategy: strategy,
    expected_embedding_model_id: expected.embedding_model_id,
    expected_embedding_version: expected.embedding_version,
    expected_contextualization_model_id: expected.contextualization_model_id,
    expected_contextualization_version: expected.contextualization_version
  };
}

function inferDocSourceType(sourceUri, sourceType = '') {
  const raw = String(sourceType || '').trim().toLowerCase();
  if (raw) return raw;
  const source = String(sourceUri || '');
  if (source.startsWith('http://') || source.startsWith('https://')) return 'url';
  if (source.startsWith('paste://')) return 'paste';
  return 'file';
}

function buildDocSourceMap(dataRoot, kbId) {
  ensureKbSeed(dataRoot, kbId, 'default');
  const parents = loadJsonArray(docParentsPath(dataRoot, kbId));
  const children = loadJsonArray(docChunksPath(dataRoot, kbId));
  const grouped = new Map();

  for (const row of parents) {
    const sourceUri = String(row?.source_uri || '');
    if (!sourceUri) continue;
    const current = grouped.get(sourceUri) || { parents: [], children: [] };
    current.parents.push(row);
    grouped.set(sourceUri, current);
  }

  for (const row of children) {
    const sourceUri = String(row?.source_uri || '');
    if (!sourceUri) continue;
    const current = grouped.get(sourceUri) || { parents: [], children: [] };
    current.children.push(row);
    grouped.set(sourceUri, current);
  }

  return grouped;
}

function summarizeDocSource(kbId, sourceUri, rows, ragConfig = {}, analysisEntry = null) {
  const parents = [...(rows.parents || [])].sort(
    (a, b) => Number(a?.sequence_no || 0) - Number(b?.sequence_no || 0)
  );
  const children = [...(rows.children || [])].sort(
    (a, b) => Number(a?.sequence_no || 0) - Number(b?.sequence_no || 0)
  );
  const first = parents[0] || children[0] || {};
  const title = String(first?.title || path.basename(String(sourceUri || '')) || sourceUri);
  const sourceType = inferDocSourceType(sourceUri, first?.source_type);
  const tags = normalizeTags(first?.tags);
  const createdAt = Math.min(
    ...[...parents, ...children].map((row) => toEpochMs(row?.created_at)).filter((ms) => ms > 0),
    Number.MAX_SAFE_INTEGER
  );
  const updatedAt = Math.max(...[...parents, ...children].map((row) => toEpochMs(row?.updated_at)), 0);
  const fullText = parents
    .map((row) => String(row?.body_text || row?.contextual_text || '').trim())
    .filter(Boolean)
    .join('\n\n')
    .trim();
  const fallbackText = children
    .map((row) => String(row?.body_text || row?.contextual_text || '').trim())
    .filter(Boolean)
    .join('\n\n')
    .trim();
  const content = fullText || fallbackText;
  const reindexStatus = buildReindexStatus(children.length ? children : parents, ragConfig, sourceType === 'paste' ? 'reembed' : 'refresh_source');

  return {
    kb_id: kbId,
    source_uri: String(sourceUri || ''),
    source_type: sourceType,
    title,
    tags,
    child_chunks: children.length,
    parent_chunks: parents.length,
    created_at: createdAt === Number.MAX_SAFE_INTEGER ? '' : toIsoString(createdAt),
    updated_at: toIsoString(updatedAt),
    preview_text: contentPreview(content),
    content: sourceType === 'paste' ? content : content.slice(0, 4000),
    content_editable: sourceType === 'paste',
    refresh_supported: sourceType === 'file' || sourceType === 'url',
    analysis_summary: String(analysisEntry?.analysis_summary || ''),
    analysis_tags: normalizeTags(analysisEntry?.analysis_tags),
    analysis_topics: normalizeTags(analysisEntry?.analysis_topics),
    analysis_entities: normalizeTags(analysisEntry?.analysis_entities),
    analysis_job_id: String(analysisEntry?.analysis_job_id || ''),
    analysis_updated_at: toIsoString(analysisEntry?.analysis_updated_at),
    duplicate_cluster_id: String(analysisEntry?.duplicate_cluster_id || ''),
    duplicate_cluster_size: Number(analysisEntry?.duplicate_cluster_size || 0),
    analysis_confidence: Number(analysisEntry?.confidence || 0),
    ...reindexStatus
  };
}

function listDocSources(dataRoot, kbId = 'default', options = {}) {
  const analysisMap = readDocAnalysisMetadata(dataRoot, kbId);
  return [...buildDocSourceMap(dataRoot, kbId).entries()]
    .map(([sourceUri, rows]) =>
      summarizeDocSource(kbId, sourceUri, rows, options.ragConfig || {}, analysisMap[String(sourceUri || '')] || null)
    )
    .sort(
      (a, b) =>
        toEpochMs(b.updated_at) - toEpochMs(a.updated_at) ||
        String(a.title || '').localeCompare(String(b.title || '')) ||
        String(a.source_uri || '').localeCompare(String(b.source_uri || ''))
    );
}

function getDocSource(dataRoot, kbId, sourceUri, options = {}) {
  return listDocSources(dataRoot, kbId, options).find((row) => String(row.source_uri || '') === String(sourceUri || '')) || null;
}

async function updateDocSource({
  dataRoot,
  kbId = 'default',
  sourceUri,
  title,
  tags,
  text,
  docStoreConfig = {}
}) {
  const existing = getDocSource(dataRoot, kbId, sourceUri, { ragConfig: docStoreConfig.ragConfig || {} });
  if (!existing) {
    throw new Error(`doc_source_not_found:${sourceUri}`);
  }

  const nextTitle = String(title || existing.title || '').trim() || existing.title || 'document';
  const nextTags = normalizeTags(tags != null ? tags : existing.tags);

  if (existing.source_type === 'paste') {
    await ingestText({
      dataRoot,
      kbId,
      sourceUri: existing.source_uri,
      title: nextTitle,
      text: String(text != null ? text : existing.content || ''),
      docStoreMode: docStoreConfig.docStoreMode,
      tags: nextTags,
      ragConfig: docStoreConfig.ragConfig,
      upstreamConfig: docStoreConfig.upstreamConfig
    });
    return getDocSource(dataRoot, kbId, existing.source_uri, { ragConfig: docStoreConfig.ragConfig || {} });
  }

  if (existing.source_type === 'file') {
    await ingestFile({
      dataRoot,
      kbId,
      filePath: existing.source_uri,
      title: nextTitle,
      docStoreMode: docStoreConfig.docStoreMode,
      tags: nextTags,
      ragConfig: docStoreConfig.ragConfig,
      upstreamConfig: docStoreConfig.upstreamConfig
    });
    return getDocSource(dataRoot, kbId, existing.source_uri, { ragConfig: docStoreConfig.ragConfig || {} });
  }

  if (existing.source_type === 'url') {
    await ingestUrl({
      dataRoot,
      kbId,
      url: existing.source_uri,
      title: nextTitle,
      maxUrlBytes: Number(docStoreConfig.urlMaxBytes || 20 * 1024 * 1024),
      redirectLimit: Number(docStoreConfig.redirectLimit || 5),
      connectTimeoutMs: Number(docStoreConfig.connectTimeoutMs || 5000),
      readTimeoutMs: Number(docStoreConfig.readTimeoutMs || 30000),
      docStoreMode: docStoreConfig.docStoreMode,
      tags: nextTags,
      ragConfig: docStoreConfig.ragConfig,
      upstreamConfig: docStoreConfig.upstreamConfig
    });
    return getDocSource(dataRoot, kbId, existing.source_uri, { ragConfig: docStoreConfig.ragConfig || {} });
  }

  throw new Error(`unsupported_doc_source_type:${existing.source_type}`);
}

async function deleteDocSourceEntry({ dataRoot, kbId = 'default', sourceUri, docStoreMode = 'lancedb_prefer' }) {
  ensureKbSeed(dataRoot, kbId, 'default');
  replaceDocParentsBySource(dataRoot, kbId, sourceUri, []);
  replaceDocChunksBySource(dataRoot, kbId, sourceUri, []);
  await removeDocSource(dataRoot, kbId, sourceUri, { mode: docStoreMode });
  return { ok: true, kbId, sourceUri };
}

function loadCodeManifest(dataRoot, codeKbId) {
  const manifest = loadJsonObject(codeManifestPath(dataRoot, codeKbId), { repos: {} });
  return manifest.repos && typeof manifest.repos === 'object' ? manifest : { repos: {} };
}

function saveCodeManifest(dataRoot, codeKbId, manifest) {
  writeJsonAtomic(codeManifestPath(dataRoot, codeKbId), manifest && typeof manifest === 'object' ? manifest : { repos: {} });
}

function codeEntryId(row) {
  if (row?.entry_id) return String(row.entry_id);
  const hash = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        path: String(row?.path || ''),
        start_line: Number(row?.start_line || 1),
        end_line: Number(row?.end_line || 1),
        language: String(row?.language || 'text'),
        symbols: String(row?.symbols || ''),
        snippet: String(row?.snippet || '')
      })
    )
    .digest('hex')
    .slice(0, 16);
  return `legacy:${hash}`;
}

function manualRepoRoot(codeKbId) {
  return `manual://${codeKbId}`;
}

function indexedPathSet(manifest) {
  const out = new Set();
  for (const repo of Object.values(manifest?.repos || {})) {
    for (const file of Object.values(repo?.files || {})) {
      const absPath = String(file?.abs_path || '').trim();
      if (absPath) out.add(absPath);
    }
  }
  return out;
}

function isManualCodeRow(row, indexedPaths) {
  if (String(row?.source_type || '') === 'manual') return true;
  const pathText = String(row?.path || '');
  return pathText ? !indexedPaths.has(pathText) : true;
}

function normalizeManualCodeEntry(row) {
  const reindexStatus = buildReindexStatus([row], row?.ragConfig || {}, 'reembed_manual_code');
  return {
    entry_id: codeEntryId(row),
    code_kb_id: String(row?.code_kb_id || 'default'),
    source_type: 'manual',
    path: String(row?.path || ''),
    start_line: Number(row?.start_line || 1),
    end_line: Number(row?.end_line || 1),
    language: String(row?.language || 'text'),
    symbols: String(row?.symbols || ''),
    snippet: String(row?.snippet || ''),
    preview_text: contentPreview(String(row?.snippet || ''), 260),
    created_at: toIsoString(row?.created_at),
    updated_at: toIsoString(row?.updated_at),
    ...reindexStatus
  };
}

function listManualCodeEntries(dataRoot, codeKbId = 'default', options = {}) {
  ensureKbSeed(dataRoot, 'default', codeKbId);
  const manifest = loadCodeManifest(dataRoot, codeKbId);
  const indexedPaths = indexedPathSet(manifest);
  const rows = loadJsonArray(codeChunksPath(dataRoot, codeKbId));

  return rows
    .filter((row) => isManualCodeRow(row, indexedPaths))
    .map((row) => normalizeManualCodeEntry({ ...row, code_kb_id: codeKbId, ragConfig: options.ragConfig || {} }))
    .sort(
      (a, b) =>
        toEpochMs(b.updated_at) - toEpochMs(a.updated_at) ||
        String(a.path || '').localeCompare(String(b.path || '')) ||
        String(a.entry_id || '').localeCompare(String(b.entry_id || ''))
    );
}

function syncManualCodeToSqlite(dataRoot, codeKbId, entry) {
  const db = openDb(dataRoot, codeKbId);
  if (!db) return;

  try {
    initCodeKbDb(db);
    rebuildIndexForFile(
      db,
      {
        repo_root: manualRepoRoot(codeKbId),
        rel_path: entry.entry_id,
        abs_path: entry.path,
        language: entry.language,
        size_bytes: Buffer.byteLength(String(entry.snippet || ''), 'utf8'),
        mtime_epoch: Math.floor(toEpochMs(entry.updated_at) || Date.now()),
        sha256: crypto.createHash('sha256').update(String(entry.snippet || '')).digest('hex'),
        indexed_at: Date.now()
      },
      [
        {
          start_line: Number(entry.start_line || 1),
          end_line: Number(entry.end_line || 1),
          symbols: String(entry.symbols || ''),
          content: String(entry.snippet || ''),
          retrieval_text: String(entry.retrieval_text || entry.snippet || ''),
          file_summary: String(entry.file_summary || ''),
          content_sha256: crypto.createHash('sha256').update(String(entry.snippet || '')).digest('hex'),
          embedding_model_id: String(entry.embedding_model_id || ''),
          embedding_version: String(entry.embedding_version || ''),
          embedded_at: String(entry.embedded_at || ''),
          contextualization_model_id: String(entry.contextualization_model_id || ''),
          contextualization_version: String(entry.contextualization_version || ''),
          contextualized_at: String(entry.contextualized_at || '')
        }
      ]
    );
  } finally {
    db.close();
  }
}

function deleteManualCodeFromSqlite(dataRoot, codeKbId, entryId) {
  const db = openDb(dataRoot, codeKbId);
  if (!db) return;

  try {
    initCodeKbDb(db);
    const rows = listIndexedFiles(db, manualRepoRoot(codeKbId));
    const match = rows.find((row) => String(row?.rel_path || '') === String(entryId || ''));
    if (match) {
      deleteFileIndex(db, Number(match.file_id));
    }
  } finally {
    db.close();
  }
}

async function enrichManualCodeEntry({ dataRoot, codeKbId, entry, ragConfig, upstreamConfig }) {
  const fileSummary = buildFileSummary(String(entry.snippet || ''), entry.language);
  const contextualized = await contextualizeCodeRows({
    dataRoot,
    codeKbId,
    repoRoot: manualRepoRoot(codeKbId),
    filePath: entry.path,
    relPath: entry.entry_id,
    language: entry.language,
    fileSummary,
    rows: [
      {
        start_line: Number(entry.start_line || 1),
        end_line: Number(entry.end_line || 1),
        symbols: String(entry.symbols || ''),
        raw_body_text: String(entry.snippet || ''),
        snippet: String(entry.snippet || ''),
        content_sha256: crypto.createHash('sha256').update(String(entry.snippet || '')).digest('hex')
      }
    ],
    ragConfig,
    upstreamConfig
  });

  const embeddingInput = truncateTokens(tokenize(String(contextualized.rows[0]?.retrieval_text || entry.snippet || '')), MAX_TOKENS).join(' ');
  const { provider, vectors } = await embedDocuments([embeddingInput], { ragConfig, upstreamConfig });
  return {
    ...entry,
    retrieval_text: String(contextualized.rows[0]?.retrieval_text || entry.snippet || ''),
    file_summary: fileSummary,
    vector: Array.isArray(vectors[0]) ? vectors[0] : [],
    embedding_model_id: provider.modelId,
    embedding_version: provider.version,
    embedded_at: new Date().toISOString(),
    contextualization_model_id: String(contextualized.rows[0]?.contextualization_model_id || ''),
    contextualization_version: String(contextualized.rows[0]?.contextualization_version || ''),
    contextualized_at: String(contextualized.rows[0]?.contextualized_at || '')
  };
}

async function upsertManualCodeEntry({
  dataRoot,
  codeKbId = 'default',
  entryId = '',
  path: entryPath,
  startLine = 1,
  endLine = 1,
  language = 'text',
  symbols = '',
  snippet = '',
  ragConfig,
  upstreamConfig
}) {
  ensureKbSeed(dataRoot, 'default', codeKbId);
  const rows = loadJsonArray(codeChunksPath(dataRoot, codeKbId));
  const manifest = loadCodeManifest(dataRoot, codeKbId);
  const indexedPaths = indexedPathSet(manifest);
  const targetId = String(entryId || '').trim();
  const idx = rows.findIndex(
    (row) => isManualCodeRow(row, indexedPaths) && String(codeEntryId(row) || '') === targetId
  );
  const existing = idx >= 0 ? rows[idx] : null;
  const now = new Date().toISOString();
  const normalized = {
    entry_id: existing?.entry_id || targetId || `manual:${crypto.randomUUID()}`,
    code_kb_id: codeKbId,
    source_type: 'manual',
    path: String(entryPath || existing?.path || 'src/example.js'),
    start_line: Number(startLine || existing?.start_line || 1),
    end_line: Number(endLine || existing?.end_line || 1),
    language: String(language || existing?.language || 'text'),
    symbols: String(symbols != null ? symbols : existing?.symbols || ''),
    snippet: String(snippet != null ? snippet : existing?.snippet || ''),
    created_at: existing?.created_at || now,
    updated_at: now
  };
  const enriched = await enrichManualCodeEntry({
    dataRoot,
    codeKbId,
    entry: normalized,
    ragConfig,
    upstreamConfig
  });

  if (idx >= 0) rows[idx] = enriched;
  else rows.push(enriched);
  writeJsonAtomic(codeChunksPath(dataRoot, codeKbId), rows);
  syncManualCodeToSqlite(dataRoot, codeKbId, enriched);
  return normalizeManualCodeEntry(enriched);
}

function deleteManualCodeEntry({ dataRoot, codeKbId = 'default', entryId }) {
  ensureKbSeed(dataRoot, 'default', codeKbId);
  const rows = loadJsonArray(codeChunksPath(dataRoot, codeKbId));
  const manifest = loadCodeManifest(dataRoot, codeKbId);
  const indexedPaths = indexedPathSet(manifest);
  const filtered = rows.filter(
    (row) => !(isManualCodeRow(row, indexedPaths) && String(codeEntryId(row) || '') === String(entryId || ''))
  );
  writeJsonAtomic(codeChunksPath(dataRoot, codeKbId), filtered);
  deleteManualCodeFromSqlite(dataRoot, codeKbId, entryId);
  return { ok: true, codeKbId, entryId };
}

function belongsToRepo(absPath, repoRootAbs) {
  const full = path.resolve(String(absPath || ''));
  if (full === repoRootAbs) return true;
  return full.startsWith(`${repoRootAbs}${path.sep}`);
}

function listIndexedRepos(dataRoot, codeKbId = 'default', options = {}) {
  ensureKbSeed(dataRoot, 'default', codeKbId);
  const manifest = loadCodeManifest(dataRoot, codeKbId);
  const rows = loadJsonArray(codeChunksPath(dataRoot, codeKbId));

  return Object.entries(manifest.repos || {})
    .map(([repoRoot, repo]) => {
      const files = Object.keys(repo?.files || {});
      const fileStates = Object.values(repo?.files || {});
      const updatedAt = Math.max(
        Number(repo?.updated_at || 0),
        ...fileStates.map((file) => Number(file?.indexed_at || 0))
      );
      const chunkCount = rows.filter(
        (row) => String(row?.source_type || '') !== 'manual' && belongsToRepo(String(row?.path || ''), repoRoot)
      ).length;
      const reindexStatus = buildReindexStatus(fileStates, options.ragConfig || {}, 'reindex_repo');
      return {
        code_kb_id: codeKbId,
        repo_root: repoRoot,
        file_count: files.length,
        chunk_count: chunkCount,
        sample_files: files.slice(0, 4),
        updated_at: toIsoString(updatedAt),
        ...reindexStatus
      };
    })
    .sort(
      (a, b) =>
        toEpochMs(b.updated_at) - toEpochMs(a.updated_at) ||
        String(a.repo_root || '').localeCompare(String(b.repo_root || ''))
    );
}

function removeIndexedRepo({ dataRoot, codeKbId = 'default', repoRoot }) {
  ensureKbSeed(dataRoot, 'default', codeKbId);
  const repoRootAbs = path.resolve(String(repoRoot || '.'));
  const rows = loadJsonArray(codeChunksPath(dataRoot, codeKbId));
  const manifest = loadCodeManifest(dataRoot, codeKbId);
  const nextRows = rows.filter(
    (row) => String(row?.source_type || '') === 'manual' || !belongsToRepo(String(row?.path || ''), repoRootAbs)
  );
  writeJsonAtomic(codeChunksPath(dataRoot, codeKbId), nextRows);

  if (manifest.repos && Object.prototype.hasOwnProperty.call(manifest.repos, repoRootAbs)) {
    delete manifest.repos[repoRootAbs];
    saveCodeManifest(dataRoot, codeKbId, manifest);
  }

  const db = openDb(dataRoot, codeKbId);
  if (db) {
    try {
      initCodeKbDb(db);
      const files = listIndexedFiles(db, repoRootAbs);
      for (const row of files) {
        deleteFileIndex(db, Number(row.file_id));
      }
    } finally {
      db.close();
    }
  }

  return { ok: true, codeKbId, repo_root: repoRootAbs };
}

module.exports = {
  listDocSources,
  getDocSource,
  updateDocSource,
  deleteDocSourceEntry,
  listManualCodeEntries,
  upsertManualCodeEntry,
  deleteManualCodeEntry,
  listIndexedRepos,
  removeIndexedRepo
};
