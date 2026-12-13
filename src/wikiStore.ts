const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const {
  isWikiEmbeddingEnabled
} = require('./wikiVectorStore');
const {
  WIKI_SEARCH_CHANNEL_MASK,
  WIKI_SEARCH_PRIMARY_MASK,
  WIKI_SEARCH_ALL_MASK
} = require('./wikiSearchTypes');
const {
  WIKI_SEARCH_SCHEMA_VERSION,
  searchIndexSupport,
  wikiSearchTableNames,
  wikiSearchEmbeddingMatches,
  openWikiSearchDb,
  createWikiSearchGeneration,
  finalizeWikiSearchGeneration,
  verifyWikiSearchGeneration,
  readActiveWikiSearchManifest,
  writeActiveWikiSearchManifest,
  getWikiSearchDiagnostics,
  searchWikiSqliteHybrid,
  readWikiSearchDocument
} = require('./wikiSearchStore');
const {
  projectWikiSearchDocuments,
  projectWikiSearchDocumentBatches,
  projectWikiSearchDeletes
} = require('./wikiSearchProjection');
const { runPagedText } = require('./llmClient');
const { resolveOpenAiModelProfile, shouldUseThinkParam } = require('./openAiModelProfile');
const { auditCitations } = require('./citationAudit');
const { formatPrompt } = require('./promptResources');
const { appDbPath, registerAppDbInitializer } = require('./sqliteDb');
const {
  changeSetSnapshot,
  editableSnapshotHash,
  hydrateWikiChangeSet,
  createWikiChangeSetInDb,
  wikiChangeSetConflict,
  validateChangeSetSourcePrecondition,
  validateChangeSetTargetPreconditions,
  validEvidenceLocator,
  validateChangeSetEvidence,
  persistWikiChangeSetConflict
} = require('./wiki/changeSetRows');
const {
  openWikiDb,
  escapeSqlLike,
  getDocByPath,
  getDocById,
  appendEvent,
  withDb
} = require('./wiki/documentDb');
const {
  WIKI_MANAGEMENT_MODES,
  SYSTEM_PAGE_PATHS,
  normalizeBodyText,
  titleFromMarkdown,
  slugify,
  normalizePath,
  assertSafeWikiPath,
  normalizeFolderPath,
  folderNameFromPath,
  folderLayerFromPath,
  fileNameFromWikiPath,
  splitTags,
  uniqueTags,
  tagsFromRow,
  extractClaims,
  extractEvidence
} = require('./wiki/documentFields');
const {
  pathPrefixEnd,
  sourceLinkFreshness,
  chunks,
  listWikiDocs,
  listWikiEvidencePage,
  getWikiDoc
} = require('./wiki/documentReads');
const {
  insertDocRow,
  updateDocRow,
  createDocDeleteStatements,
  deleteDocRow,
  rewritePathPrefix,
  wikiMoveDestination,
  planWikiBacklinkSizes,
  moveDocRow
} = require('./wiki/documentWrites');
const {
  listWikiFolders,
  listWikiTreeChildren,
  createWikiFolder,
  reorderWikiFolders,
  wikiFolderRenamePaths,
  wikiFolderDocuments
} = require('./wiki/folders');
const { exportLegacyKbZip, readLegacyKbImport, restoreLegacyKbImport } = require('./wiki/kbLegacyArchive');
const { importKbFolderRows } = require('./wiki/kbRestoreRows');
const {
  MATERIALIZE_COVERAGE_VERSION,
  materializeMarkdownBlocks,
  materializeEvidenceTerms,
  materializeCoverageReport,
  revalidateMaterializeCoverageForApply
} = require('./wiki/materializeCoverage');
const {
  isoNow,
  randomId,
  sha256,
  asObject,
  parseStoredJson
} = require('./wiki/rowValues');
const { initWikiSchema } = require('./wiki/schema');
const {
  queueSearchIndex,
  pendingSearchIndexSyncCount,
  searchProjectionSnapshots,
  readSearchIndexQueueBatch,
  markSearchProjectionSuccess,
  markSearchProjectionFailure
} = require('./wiki/searchQueue');
const {
  ensureSeedDoc,
  schemaSeed,
  rebuildWikiIndex,
  appendLog
} = require('./wiki/systemPages');

const DEFAULT_WIKI_CONFIG = Object.freeze({
  databaseFile: 'llm_wiki.sqlite',
  maxRawSourceChars: 40000,
  richImportEnabled: true,
  maxWikiPageChars: 40000,
  queryMaxPages: 8,
  bm25Limit: 40,
  searchRankingMode: 'vector_first',
  denseTopK: 20,
  denseLexicalWeight: 0.01,
  bm25AppendTopN: 2,
  bm25MinAppend: 0,
  graphAppendTopN: 3,
  semanticLimit: 60,
  semanticSearchEnabled: true,
  searchSchemaVersion: 2,
  annEnabled: true,
  annLimit: 60,
  annRefineFactor: 10,
  ngramLimit: 40,
  exactLimit: 20,
  graphEnabled: true,
  graphSeedLimit: 5,
  graphPerSeedLimit: 2,
  graphTotalLimit: 10,
  rrfK: 60,
  annWeight: 1,
  bm25Weight: 0.85,
  ngramWeight: 0.7,
  exactWeight: 1.2,
  graphWeight: 0.2,
  maxChunksPerDoc: 3,
  searchManifestCacheTtlMs: 5000,
  searchOptimizeWriteBatchThreshold: 20,
  searchGenerationRetention: 2,
  searchSyncMode: 'after_commit',
  searchSyncModeVersion: 1,
  includeNeedsRefreshInRag: false,
  semanticScoreThreshold: 0.7,
  embeddingProvider: 'local_transformers',
  embeddingModel: 'exp-models/dragonkue-KoEn-E5-Tiny-ONNX',
  embeddingDimensions: 384,
  embeddingDevice: 'cpu',
  embeddingDtype: 'q8',
  embeddingBatchMode: 'fixed',
  embeddingBatchSize: 1,
  embeddingMaxBatchSize: 1,
  embeddingMaxBatchTokens: 16384,
  embeddingCacheEnabled: true,
  embeddingCacheMaxEntries: 250000,
  embeddingChunkPolicyVersion: 2,
  searchLexicalFirst: true,
  searchProjectionPipelineDepth: 2,
  embeddingBaseUrl: '',
  embeddingTokenEnv: 'UPSTREAM_BEARER_TOKEN',
  embeddingTimeoutMs: 60000,
  queryRawFallback: true,
  rawSourceEditMode: 'replace_row',
  writeQueryAnswers: 'manual',
  defaultQueryOutputFormat: 'markdown'
});

const MATERIALIZE_MIN_TIMEOUT_MS = 60000;
const MATERIALIZE_DEFAULT_MAX_WIKI_PAGE_CHARS = 200000;
const MATERIALIZE_MAX_OUTPUT_TOKENS = 8192;
const MATERIALIZE_MAX_CONTINUATIONS = 4;
const MATERIALIZE_PLAN_MAX_PROMPT_BYTES = 192 * 1024;
const DEFAULT_WIKI_SCHEMA_RULES = Object.freeze({
  allowedTypes: ['source_summary', 'concept', 'entity', 'synthesis', 'query'],
  allowedCategories: ['sources', 'source_summary', 'concepts', 'concept', 'entities', 'entity', 'syntheses', 'synthesis', 'queries', 'query'],
  allowedManagementModes: WIKI_MANAGEMENT_MODES,
  requiredFields: ['summary', 'category'],
  evidenceRequiredForClaims: true
});

function normalizeConfig(config: any = {}) {
  const raw = asObject(config.wiki || config);
  return { ...DEFAULT_WIKI_CONFIG, ...raw };
}

function maxWikiPageChars(cfg, options: any = {}) {
  const configured = Number(cfg.maxWikiPageChars || DEFAULT_WIKI_CONFIG.maxWikiPageChars);
  const base = Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_WIKI_CONFIG.maxWikiPageChars;
  if (!options.materialize) return base;
  return Math.max(base, MATERIALIZE_DEFAULT_MAX_WIKI_PAGE_CHARS);
}

function maxRawSourceChars(cfg) {
  const configured = Number(cfg.maxRawSourceChars || DEFAULT_WIKI_CONFIG.maxRawSourceChars);
  return Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_WIKI_CONFIG.maxRawSourceChars;
}

function importBodyLimit(layer, cfg) {
  return String(layer || '') === 'raw' ? maxRawSourceChars(cfg) : maxWikiPageChars(cfg);
}

function assertImportBodySize(bodyMarkdown, layer, cfg, errorCode, detail = '') {
  const bodyLength = String(bodyMarkdown || '').length;
  const limit = importBodyLimit(layer, cfg);
  if (bodyLength <= limit) return;
  const err: any = new Error(`${errorCode}:${detail}:${bodyLength}:${limit}`);
  err.code = errorCode;
  throw err;
}

function wikiDbPath(dataRoot, config: any = {}) {
  return appDbPath(dataRoot, normalizeConfig(config));
}

const wikiInitResults = new Map();

function wikiInitKey(dataRoot, config: any = {}) {
  const cfg = normalizeConfig(config);
  return `${path.resolve(wikiDbPath(dataRoot, cfg))}::file`;
}

registerAppDbInitializer('wiki', initWikiSchema);

function renameWikiFolder(dataRoot, input: any = {}, config = {}, runtime?) {
  const { oldPath, newPath } = wikiFolderRenamePaths(input);
  const db = openWikiDb(dataRoot, config);
  const backlinks = runtime && oldPath !== newPath && planWikiBacklinkSizes(db, wikiFolderDocuments(db, oldPath)
    .map(existing => ({ existing, nextPath: rewritePathPrefix(existing.path, oldPath, newPath) })), runtime);
  const commit = (sizes?) => renameWikiFolderPrepared(dataRoot, input, config, oldPath, newPath, sizes);
  return backlinks ? backlinks.measure().then(commit) : commit();
}

function renameWikiFolderPrepared(dataRoot, input, config, oldPath, newPath, wikiBacklinkSizes?) {
  const cfg = normalizeConfig(config);
  const searchProjectionEnabled = shouldScheduleSearchProjectionForConfig(cfg);
  const out = withDb(dataRoot, cfg, (db) => {
    const tx = db.transaction(() => {
      const duplicate = db.prepare('SELECT * FROM wiki_folders WHERE path = ?').get(newPath);
      if (duplicate && duplicate.path !== oldPath) throw new Error(`wiki_folder_exists:${newPath}`);
      const now = isoNow();
      const existing = db.prepare('SELECT * FROM wiki_folders WHERE path = ?').get(oldPath);
      if (existing) {
        db.prepare('UPDATE wiki_folders SET path = ?, name = ?, updated_at = ? WHERE path = ?')
          .run(newPath, String(input.name || folderNameFromPath(newPath)).trim() || folderNameFromPath(newPath), now, oldPath);
      } else {
        db.prepare(
          `INSERT INTO wiki_folders(id, layer, path, name, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, 0, ?, ?)`
        ).run(randomId('folder'), folderLayerFromPath(newPath), newPath, folderNameFromPath(newPath), now, now);
      }
      const childFolders = db.prepare("SELECT * FROM wiki_folders WHERE path LIKE ? ESCAPE '!'")
        .all(`${escapeSqlLike(oldPath)}/%`);
      for (const folder of childFolders) {
        const nextChildPath = rewritePathPrefix(folder.path, oldPath, newPath);
        db.prepare('UPDATE wiki_folders SET path = ?, name = ?, updated_at = ? WHERE id = ?')
          .run(nextChildPath, folderNameFromPath(nextChildPath), now, folder.id);
      }
      const docs = wikiFolderDocuments(db, oldPath);
      for (const doc of docs) {
        moveDocRow(db, doc.id, { newPath: rewritePathPrefix(doc.path, oldPath, newPath) }, {
          searchProjectionEnabled,
          wikiBacklinkSizes,
          recordMutation: false
        });
      }
      appendEvent(db, 'folder_rename', existing?.id || '', `Renamed folder ${oldPath} to ${newPath}`, { old_path: oldPath, path: newPath });
      if (folderLayerFromPath(oldPath) === 'wiki' && docs.length) {
        rebuildWikiIndex(db);
        appendLog(db, 'edit', newPath, [`Moved ${docs.length} Wiki pages from ${oldPath}.`]);
      }
      return db.prepare('SELECT * FROM wiki_folders WHERE path = ?').get(newPath);
    });
    return tx();
  });
  scheduleSearchProjectionDrain(dataRoot, { limit: 100 }, cfg);
  return out;
}

function moveWikiFolder(dataRoot, input: any = {}, config = {}, runtime?) {
  const layer = String(input.layer || 'wiki').trim() === 'raw' ? 'raw' : 'wiki';
  const oldPath = normalizeFolderPath(input.path || input.oldPath, layer);
  if (oldPath === 'wiki' || oldPath === 'raw') throw new Error(`wiki_folder_root_move_blocked:${oldPath}`);
  const targetParent = normalizeFolderPath(
    input.targetParentPath || input.targetParent || input.targetFolder || input.parentPath || layer,
    folderLayerFromPath(oldPath)
  );
  const newPath = normalizeFolderPath(
    input.newPath || `${targetParent.replace(/\/+$/g, '')}/${folderNameFromPath(oldPath)}`,
    folderLayerFromPath(oldPath)
  );
  if (newPath === oldPath) {
    return withDb(dataRoot, config, (db) => (
      db.prepare('SELECT * FROM wiki_folders WHERE path = ?').get(oldPath) || {
        ok: true,
        layer: folderLayerFromPath(oldPath),
        path: oldPath,
        name: folderNameFromPath(oldPath),
        moved: false
      }
    ));
  }
  if (newPath.startsWith(`${oldPath}/`)) throw new Error(`wiki_folder_move_into_self_blocked:${oldPath}:${newPath}`);
  return renameWikiFolder(dataRoot, {
    layer: folderLayerFromPath(oldPath),
    path: oldPath,
    newPath,
    name: input.name || folderNameFromPath(newPath)
  }, config, runtime);
}

function deleteWikiFolder(dataRoot, input: any = {}, config = {}) {
  const cfg = normalizeConfig(config);
  const searchProjectionEnabled = shouldScheduleSearchProjectionForConfig(cfg);
  const out = withDb(dataRoot, cfg, (db) => {
    const tx = db.transaction(() => {
      const folderPath = normalizeFolderPath(input.path, input.layer || 'wiki');
      if (folderPath === 'wiki' || folderPath === 'raw') throw new Error(`wiki_folder_root_delete_blocked:${folderPath}`);
      const childDocs = db.prepare(
        "SELECT id, path, layer, status FROM wiki_docs WHERE path LIKE ? ESCAPE '!' ORDER BY length(path) DESC, path DESC"
      ).all(`${escapeSqlLike(folderPath)}/%`);
      const deleteStatements = createDocDeleteStatements(db);
      for (const doc of childDocs) {
        deleteDocRow(db, doc.id, true, { searchProjectionEnabled, deleteStatements });
      }
      const folderDelete = db.prepare("DELETE FROM wiki_folders WHERE path = ? OR path LIKE ? ESCAPE '!'")
        .run(folderPath, `${escapeSqlLike(folderPath)}/%`);
      appendEvent(db, 'folder_delete', '', `Deleted folder ${folderPath}`, {
        path: folderPath,
        deleted_docs: childDocs.length,
        deleted_folders: Number(folderDelete.changes || 0)
      });
      if (folderLayerFromPath(folderPath) === 'wiki' && childDocs.length) {
        rebuildWikiIndex(db);
        appendLog(db, 'edit', folderPath, [`Deleted ${childDocs.length} Wiki pages.`]);
      }
      return {
        ok: true,
        path: folderPath,
        deletedDocs: childDocs.length,
        deletedFolders: Number(folderDelete.changes || 0)
      };
    });
    return tx();
  });
  if (searchProjectionEnabled && Number(out?.deletedDocs || 0) > 0) {
    scheduleSearchProjectionDrain(dataRoot, { limit: Math.max(100, Number(out.deletedDocs || 0) + 1), delayMs: 25 }, cfg);
  }
  return out;
}

function wikiImportCanceled() {
  const err: any = new Error('job_canceled');
  err.code = 'job_canceled';
  return err;
}

function assertNotWikiImportCanceled(shouldCancel) {
  if (typeof shouldCancel === 'function' && shouldCancel()) {
    throw wikiImportCanceled();
  }
}

function markdownImportError(code, detail = '') {
  const err: any = new Error(detail ? String(detail) : String(code || 'markdown_import_error'));
  err.code = String(code || 'markdown_import_error');
  return err;
}

function markdownImportPathDetail(value) {
  return String(value || '').replace(/\0/g, '\\0');
}

function markdownImportSourceRoot(folderPath) {
  const raw = String(folderPath || '').trim();
  if (!raw) throw markdownImportError('markdown_import_folder_required');
  let root;
  try {
    root = path.resolve(raw);
  } catch (err) {
    throw markdownImportError('markdown_import_invalid_folder_path', markdownImportPathDetail(raw));
  }
  let stat;
  try {
    stat = fs.statSync(root);
  } catch (err) {
    const code = String(err?.code || '');
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      throw markdownImportError('markdown_import_folder_not_found', root);
    }
    if (code === 'EACCES' || code === 'EPERM') {
      throw markdownImportError('markdown_import_folder_unreadable', `${root}:${code}`);
    }
    if (code === 'ERR_INVALID_ARG_VALUE' || code === 'ERR_INVALID_ARG_TYPE') {
      throw markdownImportError('markdown_import_invalid_folder_path', markdownImportPathDetail(raw));
    }
    throw markdownImportError('markdown_import_folder_stat_failed', `${root}:${code || err?.message || 'unknown'}`);
  }
  if (!stat.isDirectory()) throw markdownImportError('markdown_import_not_directory', root);
  return root;
}

function markdownImportBaseWikiPath(root, input: any = {}) {
  const targetMode = String(input.targetMode || input.target_mode || 'folder_name').trim();
  if (targetMode === 'custom') {
    return normalizeFolderPath(input.targetPath || input.target_path || '', 'wiki');
  }
  if (targetMode !== 'folder_name') throw new Error(`invalid_markdown_import_target_mode:${targetMode}`);
  const folderName = path.basename(root);
  if (!folderName) throw new Error('markdown_import_folder_name_required');
  return normalizeFolderPath(`wiki/${folderName}`, 'wiki');
}

function markdownImportConflictPolicy(input: any = {}) {
  const policy = String(input.conflictPolicy || input.conflict_policy || 'skip').trim() || 'skip';
  if (!new Set(['skip', 'overwrite', 'rename']).has(policy)) {
    throw new Error(`invalid_markdown_import_conflict_policy:${policy}`);
  }
  return policy;
}

function walkMarkdownImportFiles(root, shouldCancel) {
  const rows = [];
  const visit = (dir) => {
    assertNotWikiImportCanceled(shouldCancel);
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      const code = String(err?.code || err?.message || 'unknown');
      throw markdownImportError('markdown_import_folder_unreadable', `${dir}:${code}`);
    }
    entries = entries
      .filter((entry) => !entry.isSymbolicLink())
      .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    for (const entry of entries) {
      assertNotWikiImportCanceled(shouldCancel);
      const filePath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(filePath);
      } else if (entry.isFile() && /\.md$/i.test(entry.name)) {
        const relativePosix = path.relative(root, filePath).split(path.sep).join('/');
        rows.push({
          sourcePath: path.resolve(filePath),
          relativePath: relativePosix
        });
      }
    }
  };
  visit(root);
  return rows.sort((a, b) => a.relativePath.localeCompare(b.relativePath, 'ko'));
}

function stripYamlQuotes(value) {
  const text = String(value || '').trim();
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    return text.slice(1, -1).trim();
  }
  return text;
}

function parseFrontmatterValue(value) {
  const text = stripYamlQuotes(value);
  if (text.startsWith('[') && text.endsWith(']')) {
    return text.slice(1, -1)
      .split(',')
      .map((item) => stripYamlQuotes(item))
      .filter(Boolean);
  }
  return text;
}

function parseMarkdownFrontmatter(markdown) {
  const text = String(markdown || '').replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/);
  if (String(lines[0] || '').trim() !== '---') {
    return { metadata: {}, bodyMarkdown: text };
  }
  const endIndex = lines.findIndex((line, index) => index > 0 && String(line || '').trim() === '---');
  if (endIndex <= 0) {
    return { metadata: {}, bodyMarkdown: text };
  }
  const metadata = {};
  let listKey = '';
  for (const line of lines.slice(1, endIndex)) {
    const listMatch = String(line || '').match(/^\s*-\s+(.+)$/);
    if (listMatch && listKey) {
      const current = Array.isArray(metadata[listKey]) ? metadata[listKey] : [];
      metadata[listKey] = [...current, stripYamlQuotes(listMatch[1])].filter(Boolean);
      continue;
    }
    const match = String(line || '').match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!match) continue;
    const key = match[1].trim().toLowerCase();
    const rawValue = match[2] || '';
    if (!rawValue.trim()) {
      metadata[key] = [];
      listKey = key;
    } else {
      metadata[key] = parseFrontmatterValue(rawValue);
      listKey = '';
    }
  }
  return {
    metadata,
    bodyMarkdown: lines.slice(endIndex + 1).join('\n').replace(/^\n/, '')
  };
}

function wikiTypeForImportedPath(docPath, metadata: any = {}) {
  const explicit = String(metadata.type || '').trim();
  if (explicit) return explicit.slice(0, 64);
  const pathText = String(docPath || '');
  if (pathText.startsWith('wiki/sources/')) return 'source_summary';
  if (pathText.startsWith('wiki/queries/')) return 'query';
  if (pathText.startsWith('wiki/outputs/')) return 'output';
  if (pathText.startsWith('wiki/guides/')) return 'guide';
  if (pathText.startsWith('wiki/references/')) return 'reference';
  if (pathText.startsWith('wiki/decisions/')) return 'decision';
  if (pathText.startsWith('wiki/research/')) return 'research';
  return 'concept';
}

function importedMarkdownTitle(bodyMarkdown, metadata: any = {}, fallbackPath = '') {
  const explicit = String(metadata.title || '').trim();
  if (explicit) return explicit.slice(0, 512);
  const fallback = path.basename(String(fallbackPath || ''), '.md') || 'Untitled';
  return titleFromMarkdown(bodyMarkdown, fallback).slice(0, 512);
}

function markdownImportFolderTags(root, baseWikiPath) {
  return uniqueTags([
    path.basename(String(root || '')),
    folderNameFromPath(baseWikiPath)
  ], 8);
}

function importedMarkdownTags(metadata: any = {}, importTags = []) {
  return uniqueTags([
    ...splitTags(importTags),
    ...splitTags(metadata.tags || metadata.tag || [])
  ], 32);
}

function isExternalMarkdownHref(href) {
  const text = String(href || '').trim();
  return !text || text.startsWith('#') || text.startsWith('//') || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(text);
}

function decodeMarkdownHrefPath(hrefPath) {
  try {
    return decodeURIComponent(String(hrefPath || ''));
  } catch {
    return String(hrefPath || '');
  }
}

function rewriteImportedMarkdownLinks(markdown, sourcePath, sourceToWikiPath) {
  if (!sourceToWikiPath || sourceToWikiPath.size === 0) return String(markdown || '');
  return String(markdown || '').replace(/(!?)\[([^\]]+)\]\(([^)\s]+)\)/g, (match, bang, label, href) => {
    if (bang || isExternalMarkdownHref(href)) return match;
    const cleanHref = String(href || '').split('#')[0].split('?')[0];
    if (!/\.md$/i.test(cleanHref)) return match;
    const targetAbs = path.resolve(path.dirname(sourcePath), decodeMarkdownHrefPath(cleanHref));
    const targetWikiPath = sourceToWikiPath.get(path.normalize(targetAbs));
    if (!targetWikiPath) return match;
    return `[[${targetWikiPath}|${String(label || '').trim() || targetWikiPath}]]`;
  });
}

function markdownImportRequestedPath(baseWikiPath, relativePath) {
  const cleanRelative = String(relativePath || '').replaceAll('\\', '/').replace(/^\/+/, '').replace(/\.md$/i, '.md');
  return assertSafeWikiPath(path.posix.join(baseWikiPath, cleanRelative));
}

function availableMarkdownImportPath(existingByPath, requestedPath, reservedPaths) {
  const ext = '.md';
  const base = requestedPath.endsWith(ext) ? requestedPath.slice(0, -ext.length) : requestedPath;
  let index = 2;
  let candidate = requestedPath;
  while (reservedPaths.has(candidate) || existingByPath.has(candidate)) {
    candidate = assertSafeWikiPath(`${base}-${index}${ext}`);
    index += 1;
  }
  return candidate;
}

function existingDocsForMarkdownImport(db, baseWikiPath) {
  const prefix = `${String(baseWikiPath || '').replace(/\/+$/g, '')}/`;
  return new Map(db.prepare(
    `SELECT id, path, layer
     FROM wiki_docs
     WHERE path >= @prefix
       AND path < @prefixEnd`
  ).all({
    prefix,
    prefixEnd: pathPrefixEnd(prefix)
  }).map((row) => [row.path, row]));
}

function planMarkdownImportTargets(db, files, baseWikiPath, conflictPolicy) {
  const reserved = new Set();
  const existingByPath = existingDocsForMarkdownImport(db, baseWikiPath);
  const rows = [];
  for (const file of files) {
    let requestedPath = '';
    try {
      requestedPath = markdownImportRequestedPath(baseWikiPath, file.relativePath);
    } catch (err) {
      rows.push({
        ...file,
        action: 'skipped',
        reason: String(err.message || err || 'invalid_path')
      });
      continue;
    }
    const existing: any = existingByPath.get(requestedPath);
    if (conflictPolicy === 'skip' && (existing || reserved.has(requestedPath))) {
      rows.push({
        ...file,
        requestedPath,
        targetPath: requestedPath,
        action: 'skipped',
        reason: existing ? 'exists' : 'duplicate'
      });
      continue;
    }
    if (conflictPolicy === 'overwrite') {
      if (reserved.has(requestedPath)) {
        rows.push({ ...file, requestedPath, targetPath: requestedPath, action: 'skipped', reason: 'duplicate' });
        continue;
      }
      if (existing && existing.layer !== 'wiki') {
        rows.push({ ...file, requestedPath, targetPath: requestedPath, action: 'skipped', reason: 'existing_non_wiki' });
        continue;
      }
      reserved.add(requestedPath);
      rows.push({
        ...file,
        requestedPath,
        targetPath: requestedPath,
        action: existing ? 'update' : 'create',
        existingId: existing?.id || ''
      });
      continue;
    }
    const targetPath = availableMarkdownImportPath(existingByPath, requestedPath, reserved);
    const renamed = targetPath !== requestedPath;
    reserved.add(targetPath);
    rows.push({
      ...file,
      requestedPath,
      targetPath,
      action: 'create',
      reason: renamed ? 'renamed' : '',
      renamed
    });
  }
  return rows;
}

function markdownImportStatusInterval(total) {
  const count = Math.max(0, Number(total || 0));
  if (count >= 10000) return 500;
  if (count >= 1000) return 100;
  if (count >= 100) return 25;
  return 1;
}

function createMarkdownImportStatusEmitter(onStatus) {
  if (typeof onStatus !== 'function') return null;
  let lastCurrent = -1;
  let lastEmittedAt = 0;
  return (row: any = {}) => {
    const progress = row.progress && typeof row.progress === 'object' ? row.progress : {};
    const phase = String(row.phase || '');
    const current = Number(progress.current || 0);
    const total = Number(progress.total || 0);
    const interval = markdownImportStatusInterval(total);
    const now = Date.now();
    const shouldEmit =
      phase !== 'importing' ||
      current <= 1 ||
      (total > 0 && current >= total) ||
      current - lastCurrent >= interval ||
      now - lastEmittedAt >= 250;
    if (!shouldEmit) return;
    lastCurrent = current;
    lastEmittedAt = now;
    onStatus(row);
  };
}

function markdownImportStatus(onStatus, row: any = {}) {
  if (typeof onStatus !== 'function') return;
  onStatus({
    status: 'running',
    ...row
  });
}

function importMarkdownFolder(dataRoot, input: any = {}, config = {}) {
  const cfg = normalizeConfig(config);
  const searchProjectionEnabled = shouldScheduleSearchProjectionForConfig(cfg);
  const shouldCancel = typeof input.shouldCancel === 'function' ? input.shouldCancel : null;
  const onStatus = createMarkdownImportStatusEmitter(input.onStatus);
  const root = markdownImportSourceRoot(input.folderPath || input.folder_path);
  const baseWikiPath = markdownImportBaseWikiPath(root, input);
  const conflictPolicy = markdownImportConflictPolicy(input);
  markdownImportStatus(onStatus, {
    phase: 'scanning',
    progress: { current: 0, total: 0, unit: 'files' },
    stats: { scanned: 0, imported: 0, created: 0, updated: 0, skipped: 0, renamed: 0 }
  });
  const files = walkMarkdownImportFiles(root, shouldCancel);
  if (files.length === 0) {
    throw markdownImportError('markdown_import_no_markdown_files', root);
  }
  const importTags = markdownImportFolderTags(root, baseWikiPath);
  const sourceToWikiPath = new Map();
  const importedPaths = [];
  const skipped = [];
  const stats = {
    scanned: files.length,
    imported: 0,
    created: 0,
    updated: 0,
    skipped: 0,
    renamed: 0
  };
  markdownImportStatus(onStatus, {
    phase: 'importing',
    progress: { current: 0, total: files.length, unit: 'files' },
    stats
  });
  const out = withDb(dataRoot, cfg, (db) => {
    const tx = db.transaction(() => {
      const planned = planMarkdownImportTargets(db, files, baseWikiPath, conflictPolicy);
      for (const item of planned) {
        if (item.action !== 'skipped' && item.targetPath) {
          sourceToWikiPath.set(path.normalize(item.sourcePath), item.targetPath);
        }
      }
      stats.skipped = planned.filter((item) => item.action === 'skipped').length;
      stats.renamed = planned.filter((item) => item.renamed).length;
      skipped.push(...planned
        .filter((item) => item.action === 'skipped')
        .map((item) => ({
          source_path: item.sourcePath,
          relative_path: item.relativePath,
          target_path: item.targetPath || item.requestedPath || '',
          reason: item.reason || 'skipped'
        })));

      let current = 0;
      for (const item of planned) {
        assertNotWikiImportCanceled(shouldCancel);
        current += 1;
        if (item.action === 'skipped') {
          markdownImportStatus(onStatus, {
            phase: 'importing',
            progress: { current, total: planned.length, unit: 'files' },
            stats
          });
          continue;
        }
        const rawMarkdown = fs.readFileSync(item.sourcePath, 'utf8');
        const parsed = parseMarkdownFrontmatter(rawMarkdown);
        const bodyMarkdown = rewriteImportedMarkdownLinks(parsed.bodyMarkdown, item.sourcePath, sourceToWikiPath);
        assertImportBodySize(
          bodyMarkdown,
          'wiki',
          cfg,
          'markdown_import_doc_too_large',
          item.relativePath || item.sourcePath
        );
        const metadata: any = parsed.metadata || {};
        const docType = wikiTypeForImportedPath(item.targetPath, metadata);
        const docInput = {
          layer: 'wiki',
          type: docType,
          path: item.targetPath,
          category: String(metadata.category || docType).trim() || docType,
          title: importedMarkdownTitle(bodyMarkdown, metadata, item.relativePath),
          summary: String(metadata.summary || metadata.description || '').trim(),
          tags: importedMarkdownTags(metadata, importTags),
          sourceUri: pathToFileURL(item.sourcePath).href,
          bodyMarkdown
        };
        let row;
        if (item.action === 'update') {
          row = updateDocRow(db, item.existingId || item.targetPath, docInput, {
            changeSummary: 'markdown folder import',
            revisionOrigin: 'import',
            searchProjectionEnabled
          });
          stats.updated += 1;
        } else {
          row = insertDocRow(db, docInput, { searchProjectionEnabled, revisionOrigin: 'import' });
          stats.created += 1;
        }
        stats.imported += 1;
        importedPaths.push(row.path);
        markdownImportStatus(onStatus, {
          phase: 'importing',
          progress: { current, total: planned.length, unit: 'files' },
          stats,
          meta: { current_source_path: item.sourcePath, current_wiki_path: row.path }
        });
      }
      appendLog(db, 'markdown_import', baseWikiPath, [
        `Imported ${stats.imported} Markdown files into ${baseWikiPath}.`,
        `Created ${stats.created}, updated ${stats.updated}, skipped ${stats.skipped}.`
      ]);
      rebuildWikiIndex(db);
      return {
        ok: true,
        folderPath: root,
        baseWikiPath,
        conflictPolicy,
        importedPaths,
        skipped,
        stats
      };
    });
    return tx();
  });
  scheduleSearchProjectionDrain(dataRoot, { limit: Math.max(100, stats.imported + 1), delayMs: 25 }, cfg);
  return out;
}

function searchProjectionDrainKey(dataRoot, config: any = {}) {
  return wikiDbPath(dataRoot, config);
}

const backgroundSearchProjectionDrains = new Map();
let backgroundSearchProjectionRunner: any = null;

function setBackgroundSearchProjectionRunner(runner) {
  backgroundSearchProjectionRunner = typeof runner === 'function' ? runner : null;
}

function clampSearchProjectionLimit(value, fallback = 100, maxValue = Number.MAX_SAFE_INTEGER) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(1, Math.min(maxValue, Math.floor(n)));
}

function emitSearchProjectionProgress(input: any = {}, progress: any = {}) {
  if (typeof input.onProgress !== 'function') return;
  try {
    input.onProgress({
      unit: 'docs',
      current: 0,
      total: 0,
      processed: 0,
      failed: 0,
      skipped: 0,
      remaining: 0,
      elapsedMs: 0,
      docsPerSecond: 0,
      etaMs: 0,
      writeBatches: 0,
      ...progress
    });
  } catch {
    // Progress reporting is observational and must not fail search projection.
  }
}

function throwIfSearchProjectionCanceled(input: any = {}) {
  if (typeof input.shouldCancel === 'function' && input.shouldCancel()) {
    throw new Error('job_canceled');
  }
}

function scheduleSearchProjectionDrain(dataRoot, input: any = {}, config = {}) {
  const cfg = normalizeConfig(config);
  const mode = String(cfg.searchSyncMode || 'manual');
  const requested = {
    limit: clampSearchProjectionLimit(input?.limit, 100),
    batchSize: Number(input?.batchSize ?? input?.batch_size ?? 0) || 0,
    preferDocId: String(input?.preferDocId || input?.docId || '').trim()
  };
  if (mode !== 'after_commit') {
    return {
      scheduled: false,
      running: false,
      reason: 'manual_search_projection',
      mode,
      requested
    };
  }

  const key = searchProjectionDrainKey(dataRoot, cfg);
  let state = backgroundSearchProjectionDrains.get(key);
  if (state?.stopping) {
    return {
      scheduled: false,
      running: state.running,
      reason: 'background_search_projection_stopping',
      mode,
      requested
    };
  }
  if (!state) {
    state = {
      dataRoot,
      config: cfg,
      timer: null,
      running: false,
      activePromise: null,
      activeController: null,
      pending: false,
      pauseCount: 0,
      retryCount: 0,
      stopping: false,
      cancelRequested: false,
      request: requested
    };
    backgroundSearchProjectionDrains.set(key, state);
  } else {
    state.dataRoot = dataRoot;
    state.config = cfg;
    state.request = {
      limit: Math.max(Number(state.request?.limit || 0), requested.limit),
      batchSize: requested.batchSize || Number(state.request?.batchSize || 0),
      preferDocId: requested.preferDocId || String(state.request?.preferDocId || '')
    };
  }
  state.pending = true;

  const arm = (delayMs) => {
    if (state.timer || state.running || state.stopping || Number(state.pauseCount || 0) > 0) return;
    state.timer = setTimeout(async () => {
      state.timer = null;
      if (state.stopping || Number(state.pauseCount || 0) > 0) return;
      state.running = true;
      state.pending = false;
      const request = state.request;
      state.request = { limit: 100, batchSize: 0, preferDocId: '' };
      const runConfig = state.config;
      const runDataRoot = state.dataRoot;
      const controller = new AbortController();
      state.activeController = controller;
      const task = (async () => {
        try {
          if (typeof backgroundSearchProjectionRunner !== 'function') {
            throw new Error('background_search_projection_runner_unavailable');
          }
          const result = await backgroundSearchProjectionRunner(
            runDataRoot,
            request,
            runConfig,
            { signal: controller.signal }
          );
          const completed = Number(result?.processed || 0) + Number(result?.skipped || 0);
          if (result?.ok) {
            state.retryCount = 0;
            if (Number(result?.remaining || 0) > 0 && completed > 0) state.pending = true;
          } else if (!state.stopping && state.retryCount < 3) {
            state.retryCount += 1;
            state.pending = true;
          }
        } catch {
          if (!state.stopping && controller.signal.aborted) {
            state.pending = true;
          } else if (!state.stopping && state.retryCount < 3) {
            state.retryCount += 1;
            state.pending = true;
          }
        } finally {
          if (state.activeController === controller) state.activeController = null;
          state.running = false;
          state.activePromise = null;
          if (state.stopping) {
            state.pending = false;
          } else if (state.pending && Number(state.pauseCount || 0) === 0) {
            const retryDelay = state.retryCount > 0 ? Math.min(30000, 1000 * (2 ** (state.retryCount - 1))) : 25;
            arm(retryDelay);
          } else if (!state.pending && Number(state.pauseCount || 0) === 0) {
            backgroundSearchProjectionDrains.delete(key);
          }
        }
      })();
      state.activePromise = task;
      await task;
    }, Math.max(0, Math.min(60000, Number(delayMs || 0))));
    if (typeof state.timer?.unref === 'function') state.timer.unref();
  };

  arm(Number(input?.delayMs ?? input?.delay_ms ?? 250));
  return {
    scheduled: true,
    running: state.running,
    reason: state.running ? 'background_search_projection_running' : 'background_search_projection_scheduled',
    mode,
    requested: state.request
  };
}

async function pauseBackgroundSearchProjectionDrains(dataRoot, config: any = {}) {
  const key = searchProjectionDrainKey(dataRoot, normalizeConfig(config));
  let state = backgroundSearchProjectionDrains.get(key);
  if (!state) {
    state = {
      dataRoot,
      config: normalizeConfig(config),
      timer: null,
      running: false,
      activePromise: null,
      activeController: null,
      pending: false,
      pauseCount: 0,
      retryCount: 0,
      stopping: false,
      cancelRequested: false,
      request: { limit: 100, batchSize: 0, preferDocId: '' }
    };
    backgroundSearchProjectionDrains.set(key, state);
  }
  state.pauseCount = Math.max(0, Number(state.pauseCount || 0)) + 1;
  if (state.timer) {
    clearTimeout(state.timer);
    state.timer = null;
  }
  if (state.activeController) {
    state.pending = true;
    state.activeController.abort('background_search_projection_paused');
  }
  const active = state.activePromise;
  if (active) await active.catch(() => {});
  return { ok: true, paused: true, key };
}

function resumeBackgroundSearchProjectionDrains(dataRoot, config: any = {}) {
  const key = searchProjectionDrainKey(dataRoot, normalizeConfig(config));
  const state = backgroundSearchProjectionDrains.get(key);
  if (!state) return { ok: true, resumed: false };
  if (state.stopping) {
    return { ok: true, resumed: false, reason: 'background_search_projection_stopping' };
  }
  state.pauseCount = Math.max(0, Number(state.pauseCount || 0) - 1);
  if (state.pauseCount > 0) return { ok: true, resumed: false, nested: true };
  if (state.pending) {
    scheduleSearchProjectionDrain(state.dataRoot, { ...state.request, delayMs: 0 }, state.config);
  } else if (!state.running) {
    backgroundSearchProjectionDrains.delete(key);
  }
  return { ok: true, resumed: true };
}

async function stopBackgroundSearchProjectionDrains(dataRoot, config: any = {}) {
  const key = searchProjectionDrainKey(dataRoot, normalizeConfig(config));
  const state = backgroundSearchProjectionDrains.get(key);
  if (!state) return { ok: true, stopped: false, running: false };
  const wasRunning = state.running === true;
  state.stopping = true;
  state.cancelRequested = true;
  state.pending = false;
  if (state.timer) {
    clearTimeout(state.timer);
    state.timer = null;
  }
  state.activeController?.abort('background_search_projection_stopping');
  const active = state.activePromise;
  if (active) await active.catch(() => {});
  return { ok: true, stopped: true, running: wasRunning };
}

function scheduleSearchProjectionAfterWrite(dataRoot, config: any = {}, rowOrResult: any = {}) {
  const docId = String(rowOrResult?.id || rowOrResult?.doc_id || '').trim();
  return scheduleSearchProjectionDrain(dataRoot, { limit: 100, preferDocId: docId }, config);
}

const searchProjectionLocks = new Map();

function withSearchProjectionLock(dataRoot, config, fn) {
  const key = searchProjectionDrainKey(dataRoot, config);
  const previous = searchProjectionLocks.get(key) || Promise.resolve();
  const next = previous.catch(() => {}).then(fn);
  const stored = next.catch(() => {}).finally(() => {
    if (searchProjectionLocks.get(key) === stored) searchProjectionLocks.delete(key);
  });
  searchProjectionLocks.set(key, stored);
  return next;
}

function initWiki(dataRoot, config: any = {}) {
  const key = wikiInitKey(dataRoot, config);
  const cached = wikiInitResults.get(key);
  if (cached) return { ...cached, cached: true };
  const db = openWikiDb(dataRoot, config);
  const now = isoNow();
  ensureSeedDoc(db, {
    layer: 'schema',
    type: 'schema',
    path: 'schema.md',
    title: 'LLM Wiki Schema',
    summary: 'Operational rules for the LLM Wiki maintainer',
    body_markdown: schemaSeed()
  });
  ensureSeedDoc(db, {
    layer: 'system',
    type: 'log',
    path: 'log.md',
    title: 'Log',
    summary: 'Wiki event timeline',
    body_markdown: `# Log\n\n## [${now.slice(0, 10)}] init | LLM Wiki\n\n- Initialized SQLite LLM Wiki.\n`
  });
  ensureSeedDoc(db, {
    layer: 'system',
    type: 'index',
    path: 'index.md',
    title: 'Wiki Index',
    summary: 'Deterministic index of active Wiki pages',
    management_mode: 'system',
    body_markdown: '# Wiki Index\n\n_No active Wiki pages._\n'
  });
  rebuildWikiIndex(db);
  const out = {
    ok: true,
    databaseFile: wikiDbPath(dataRoot, config),
    docs: db.prepare('SELECT COUNT(*) AS n FROM wiki_docs').get().n,
    searchPending: pendingSearchIndexSyncCount(db)
  };
  const pendingProjectionCount = Number(out.searchPending || 0);
  // A completed legacy generation can have an empty queue and no SQLite index.
  const searchState = wikiSearchState(db);
  const needsMigration = !!db.prepare("SELECT 1 FROM wiki_docs WHERE layer='wiki' LIMIT 1").get()
    && (!fs.existsSync(path.join(dataRoot, 'wiki_search.sqlite')) || searchState.requiresFullRebuild
      || (isWikiEmbeddingEnabled(config) && !wikiSearchEmbeddingMatches(searchState.activeManifest, config)));
  if (pendingProjectionCount > 0 || needsMigration) {
    scheduleSearchProjectionDrain(dataRoot, { limit: Math.max(100, pendingProjectionCount), delayMs: 500 }, config);
  }
  wikiInitResults.set(key, out);
  return out;
}

function seedBundledDefaultWiki(dataRoot, bundleDir, config: any = {}) {
  const cfg = normalizeConfig(config);
  const folderPath = 'wiki/default-security-kb';
  const searchProjectionEnabled = shouldScheduleSearchProjectionForConfig(cfg);

  const inserted = withDb(dataRoot, config, (db) => db.transaction(() => {
    db.exec('CREATE TABLE IF NOT EXISTS wiki_default_kb_state (id INTEGER PRIMARY KEY CHECK (id = 1))');
    if (db.prepare('SELECT 1 FROM wiki_default_kb_state WHERE id = 1').get()) return 0;
    const markInitialized = db.prepare('INSERT INTO wiki_default_kb_state (id) VALUES (1)');
    if (db.prepare("SELECT 1 FROM wiki_docs WHERE layer IN ('raw', 'wiki') LIMIT 1").get()
      || db.prepare('SELECT 1 FROM wiki_folders LIMIT 1').get()) {
      markInitialized.run();
      return 0;
    }

    const files = fs.readdirSync(bundleDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /^[a-z0-9-]+\.md$/.test(entry.name))
      .map((entry) => entry.name)
      .sort();
    if (!files.length) throw new Error('default_kb_empty_bundle');

    importKbFolderRows(db, [{ layer: 'wiki', path: folderPath, name: '기본 보안 KB' }]);
    for (const [index, file] of files.entries()) {
      const parsed = parseMarkdownFrontmatter(fs.readFileSync(path.join(bundleDir, file), 'utf8'));
      const metadata: Record<string, unknown> = parsed.metadata;
      const bodyMarkdown = parsed.bodyMarkdown;
      if (!bodyMarkdown.trim()) {
        throw new Error('default_kb_empty_document:' + file);
      }
      insertDocRow(db, {
        layer: 'wiki',
        type: 'concept',
        path: folderPath + '/' + file,
        sortOrder: file === 'index.md' ? 0 : index + 1,
        title: importedMarkdownTitle(bodyMarkdown, metadata, file),
        summary: String(metadata.summary || ''),
        sourceUri: String(metadata.source || ''),
        tags: importedMarkdownTags(metadata),
        bodyMarkdown
      }, { searchProjectionEnabled, revisionOrigin: 'import' });
    }
    const originalArchive = path.join(bundleDir, 'original-wiki.zip');
    const originals = importLegacyKbZip(dataRoot, originalArchive, { conflictPolicy: 'skip' }, config);
    if (!originals.stats?.wikiImported || originals.stats.skipped) {
      throw new Error('default_kb_original_archive_incomplete');
    }
    markInitialized.run();
    return files.length + originals.stats.wikiImported;
  }).immediate());

  if (inserted && searchProjectionEnabled) {
    scheduleSearchProjectionDrain(dataRoot, { limit: Math.max(100, inserted), delayMs: 500 }, config);
  }
  return inserted;
}

function createWikiDoc(dataRoot, input, config: any = {}) {
  const cfg = normalizeConfig(config);
  const searchProjectionEnabled = shouldScheduleSearchProjectionForConfig(cfg);
  const body = String(input?.body_markdown || input?.bodyMarkdown || '');
  const layer = String(input?.layer || 'wiki');
  const keepExisting = input?.ifExists === 'skip';
  const requiresSplit = layer !== 'raw' && body.length > maxWikiPageChars(cfg);
  if (!keepExisting && requiresSplit) {
    return { status: 'split_required', candidates: suggestSplit({ bodyMarkdown: body }) };
  }
  const out = withDb(dataRoot, config, (db) => {
    const tx = db.transaction(() => {
      if (keepExisting) {
        const existing = getDocByPath(db, normalizePath(input.path, input.title, layer, input.type));
        if (existing) return { ...existing, skipped: true };
        if (requiresSplit) return { status: 'split_required', candidates: suggestSplit({ bodyMarkdown: body }) };
      }
      const row = insertDocRow(db, input, {
        searchProjectionEnabled,
        changeSummary: input?.changeSummary || input?.change_summary || 'create',
        revisionOrigin: input?.editOrigin || input?.edit_origin || input?.revisionOrigin || input?.revision_origin || input?.origin || 'create'
      });
      if (row.layer === 'wiki') {
        rebuildWikiIndex(db);
        appendLog(db, 'edit', row.title, [`Created [[${row.path}]].`]);
      } else if (row.layer === 'raw') {
        appendLog(db, 'ingest', row.title, [`Saved source revision ${row.source_revision}: [[${row.path}]].`]);
      }
      return row;
    });
    return keepExisting ? tx.immediate() : tx();
  });
  if (out.id && !out.skipped) scheduleSearchProjectionAfterWrite(dataRoot, cfg, out);
  return out;
}

function updateWikiDoc(dataRoot, id, patch, config: any = {}, runtime?) {
  const db=openWikiDb(dataRoot,config),existing=getDocById(db,id);
  const {storedWikiSize,measureStoredWikiEdit}=require('./knowledge/wikiStoredSize');
  if (!existing || !storedWikiSize(db,existing.id)) return updateWikiDocMeasured(dataRoot,id,patch,config);
  const revision=existing.revision;
  return measureStoredWikiEdit(db,existing,patch,runtime).then(measured=>updateWikiDocMeasured(dataRoot,id,
    {...patch,expectedRevision:patch.expectedRevision || patch.expected_revision || revision},config,measured));
}

function updateWikiDocMeasured(dataRoot, id, patch, config: any = {}, measured?) {
  const cfg = normalizeConfig(config);
  const searchProjectionEnabled = shouldScheduleSearchProjectionForConfig(cfg);
  const out = withDb(dataRoot, config, (db) => {
    const existing = getDocById(db, id);
    if (!existing) throw new Error(`wiki_doc_not_found:${id}`);
    if (existing.layer === 'raw') throw new Error(`raw_source_immutable:${existing.path}`);
    if (['index.md', 'log.md'].includes(existing.path)) {
      throw new Error(`wiki_system_page_update_blocked:${existing.path}`);
    }
    const body = Object.prototype.hasOwnProperty.call(patch || {}, 'body_markdown')
      ? String(patch.body_markdown || '')
      : Object.prototype.hasOwnProperty.call(patch || {}, 'bodyMarkdown')
        ? String(patch.bodyMarkdown || '')
        : null;
    if (!measured && body != null && body.length > maxWikiPageChars(cfg)) {
      return { status: 'split_required', candidates: suggestSplit({ bodyMarkdown: body }) };
    }
    const tx = db.transaction(() => {
      const current = getDocById(db, id);
      if (!current) throw new Error(`wiki_doc_not_found:${id}`);
      const expectedRevision = Number(patch.expectedRevision || patch.expected_revision || patch.baseRevision || patch.base_revision || 0) || 0;
      const baseContentHash = String(patch.baseContentHash || patch.base_content_hash || '').trim();
      const expectedPath = String(patch.expectedPath || patch.expected_path || '').trim();
      if ((expectedRevision && expectedRevision !== Number(current.revision || 0))
        || (baseContentHash && baseContentHash !== current.content_hash)
        || (expectedPath && expectedPath !== current.path)) {
        throw new Error(`wiki_update_conflict:${current.path}`);
      }
      const row = updateDocRow(db, id, patch, {
        wikiSizeValidation:measured,
        searchProjectionEnabled,
        changeSummary: patch.changeSummary || patch.change_summary || 'update',
        revisionOrigin: patch.editOrigin || patch.edit_origin || patch.revisionOrigin || patch.revision_origin || patch.origin || 'manual'
      });
      if (row.layer === 'wiki') {
        rebuildWikiIndex(db);
        appendLog(db, 'edit', row.title, [`Updated [[${row.path}]] at revision ${row.revision}.`]);
      } else if (row.layer === 'schema') {
        appendLog(db, 'schema_edit', row.title, [`Updated [[schema.md]] at revision ${row.revision}.`]);
      }
      return row;
    });
    return tx();
  });
  scheduleSearchProjectionAfterWrite(dataRoot, cfg, out);
  return out;
}

function moveWikiDoc(dataRoot, id, input: any = {}, config = {}, runtime?) {
  const db=openWikiDb(dataRoot,config),existing=getDocById(db,id);
  if (!existing) return moveWikiDocMeasured(dataRoot,id,input,config);
  const { title, nextPath } = wikiMoveDestination(existing, input);
  const {storedWikiSize,measureStoredWikiEdit}=require('./knowledge/wikiStoredSize');
  const rename = title !== existing.title && storedWikiSize(db, existing.id);
  const backlinks = planWikiBacklinkSizes(db, [{ existing, nextPath, title }], runtime);
  if (!rename && !backlinks) return moveWikiDocMeasured(dataRoot,id,input,config);
  return (async () => {
    const measured = rename ? await measureStoredWikiEdit(db, existing, { title }, runtime) : null;
    return moveWikiDocMeasured(dataRoot, id, input, config, measured, await backlinks?.measure());
  })();
}

function moveWikiDocMeasured(dataRoot, id, input: any = {}, config = {}, measured?, wikiBacklinkSizes?) {
  const cfg = normalizeConfig(config);
  const searchProjectionEnabled = shouldScheduleSearchProjectionForConfig(cfg);
  const out = withDb(dataRoot, cfg, (db) => {
    const tx = db.transaction(() => {
      const row = moveDocRow(db, id, input, { searchProjectionEnabled, wikiSizeValidation:measured, wikiBacklinkSizes });
      if (row.layer === 'wiki') {
        rebuildWikiIndex(db);
        appendLog(db, 'edit', row.title, [`Moved Wiki page to [[${row.path}]].`]);
      }
      return row;
    });
    return tx();
  });
  scheduleSearchProjectionAfterWrite(dataRoot, cfg, out);
  return out;
}

function wikiMoveAndUpdatePath(existing, input) {
  const requestedPath = String(input.newPath || input.new_path || input.path || existing.path).trim();
  return normalizePath(requestedPath, input.title || existing.title, existing.layer, input.type || existing.type);
}

function wikiExplicitBody(input) {
  if (Object.prototype.hasOwnProperty.call(input, 'body_markdown')) return String(input.body_markdown || '');
  if (Object.prototype.hasOwnProperty.call(input, 'bodyMarkdown')) return String(input.bodyMarkdown || '');
  return null;
}

function moveAndUpdateWikiDoc(dataRoot, id, input: any = {}, config = {}, runtime?) {
  const db=openWikiDb(dataRoot,config),existing=getDocById(db,id);
  const {storedWikiSize,measureStoredWikiEdit}=require('./knowledge/wikiStoredSize');
  if (!existing || existing.layer !== 'wiki') return moveAndUpdateWikiDocMeasured(dataRoot,id,input,config);
  const nextPath = wikiMoveAndUpdatePath(existing, input);
  const size = storedWikiSize(db, existing.id);
  const explicitBody = wikiExplicitBody(input);
  // The supplied body replaces this document's self-links later in the same transaction.
  const backlinks = planWikiBacklinkSizes(db, [{ existing, nextPath }], runtime, size && explicitBody !== null ? existing.id : undefined);
  if (!size && !backlinks) return moveAndUpdateWikiDocMeasured(dataRoot,id,input,config);
  const body = explicitBody ?? backlinks?.bodyFor(existing.id);
  const prospective = body === undefined ? input : { ...input, body_markdown: body };
  const expectedRevision = input.expectedRevision || input.expected_revision || existing.revision;
  return (async () => {
    const measured = size ? await measureStoredWikiEdit(db, existing, prospective, runtime) : null;
    return moveAndUpdateWikiDocMeasured(dataRoot, id, { ...input, expectedRevision }, config, measured, await backlinks?.measure());
  })();
}

function moveAndUpdateWikiDocMeasured(dataRoot, id, input: any = {}, config = {}, measured?, wikiBacklinkSizes?) {
  const cfg = normalizeConfig(config);
  const searchProjectionEnabled = shouldScheduleSearchProjectionForConfig(cfg);
  const body = wikiExplicitBody(input);
  if (!measured && body != null && body.length > maxWikiPageChars(cfg)) {
    return { status: 'split_required', candidates: suggestSplit({ bodyMarkdown: body }) };
  }
  const out = withDb(dataRoot, cfg, (db) => {
    const tx = db.transaction(() => {
      const existing = getDocById(db, id);
      if (!existing || existing.layer !== 'wiki') throw new Error(`wiki_doc_not_found:${id}`);
      if (SYSTEM_PAGE_PATHS.has(existing.path)) throw new Error(`wiki_system_page_update_blocked:${existing.path}`);
      const expectedRevision = Number(input.expectedRevision || input.expected_revision || input.baseRevision || input.base_revision || 0) || 0;
      const baseContentHash = String(input.baseContentHash || input.base_content_hash || '').trim();
      const expectedPath = String(input.expectedPath || input.expected_path || '').trim();
      if ((expectedRevision && expectedRevision !== Number(existing.revision || 0))
        || (baseContentHash && baseContentHash !== existing.content_hash)
        || (expectedPath && expectedPath !== existing.path)) {
        throw new Error(`wiki_update_conflict:${existing.path}`);
      }
      const nextPath = wikiMoveAndUpdatePath(existing, input);
      const duplicate = getDocByPath(db, nextPath);
      if (duplicate && duplicate.id !== existing.id) throw new Error(`wiki_path_exists:${nextPath}`);
      const changeSummary = String(input.changeSummary || input.change_summary || 'direct wiki edit');
      const editOrigin = String(input.editOrigin || input.edit_origin || input.revisionOrigin || input.revision_origin || input.origin || 'manual');
      const patch: any = { ...input };
      delete patch.path;
      delete patch.newPath;
      delete patch.new_path;
      let target = existing;
      if (nextPath !== existing.path) {
        target = moveDocRow(db, existing.id, {
          newPath: nextPath,
          title: existing.title,
          type: input.type || existing.type,
          category: Object.prototype.hasOwnProperty.call(input, 'category') ? input.category : existing.category,
          sortOrder: input.sortOrder ?? input.sort_order ?? existing.sort_order,
          origin: editOrigin
        }, {
          searchProjectionEnabled,
          wikiBacklinkSizes,
          skipBacklinkDocId: measured && body !== null ? existing.id : undefined,
          revisionOrigin: editOrigin,
          recordMutation: false
        });
      }
      const row = updateDocRow(db, target.id, patch, {
        wikiSizeValidation:measured,
        searchProjectionEnabled,
        changeSummary,
        revisionOrigin: editOrigin
      });
      rebuildWikiIndex(db);
      appendLog(db, 'edit', row.title, [
        nextPath !== existing.path
          ? `Updated and moved [[${existing.path}]] to [[${row.path}]] atomically.`
          : `Updated [[${row.path}]] atomically.`,
        `Change summary: ${changeSummary}`
      ]);
      appendEvent(db, 'doc_move_update', row.id, `Atomically updated ${existing.path} to ${row.path}`, {
        old_path: existing.path,
        path: row.path,
        change_summary: changeSummary,
        edit_origin: editOrigin
      });
      return {
        ...getDocById(db, row.id),
        previousPath: existing.path,
        moved: row.path !== existing.path,
        atomic: true
      };
    });
    return tx();
  });
  scheduleSearchProjectionAfterWrite(dataRoot, cfg, out);
  return out;
}

function bulkWikiMovePath(existing, targetFolder) {
  return `${targetFolder.replace(/\/+$/g, '')}/${fileNameFromWikiPath(existing.path, existing.title)}`;
}

function moveWikiDocs(dataRoot, input: any = {}, config = {}, runtime?) {
  const rawPaths = Array.isArray(input.paths) ? input.paths : Array.isArray(input.items) ? input.items : [];
  const paths = rawPaths
    .map((item) => String(item?.path || item?.id || item || '').trim())
    .filter(Boolean)
    .slice(0, 500);
  if (!paths.length) throw new Error('wiki_bulk_move_paths_required');
  const targetFolder = normalizeFolderPath(
    input.targetFolder || input.target_folder || input.folderPath || input.folder_path || input.parentPath,
    input.layer || 'wiki'
  );
  const db = openWikiDb(dataRoot, config);
  const targetLayer = folderLayerFromPath(targetFolder);
  const candidates = new Map();
  if (runtime) for (const docPath of paths) {
    const existing = getDocById(db, docPath);
    if (existing?.layer === targetLayer && !candidates.has(existing.id)) {
      candidates.set(existing.id, { existing, nextPath: bulkWikiMovePath(existing, targetFolder) });
    }
  }
  const backlinks = planWikiBacklinkSizes(db, [...candidates.values()], runtime);
  const commit = (sizes?) => moveWikiDocsPrepared(dataRoot, paths, targetFolder, targetLayer, config, sizes);
  return backlinks ? backlinks.measure().then(commit) : commit();
}

function moveWikiDocsPrepared(dataRoot, paths, targetFolder, targetLayer, config, wikiBacklinkSizes?) {
  const cfg = normalizeConfig(config);
  const searchProjectionEnabled = shouldScheduleSearchProjectionForConfig(cfg);
  const out = withDb(dataRoot, cfg, (db) => {
    const tx = db.transaction(() => {
      const moved = [];
      const skipped = [];
      const seenPaths = new Set();
      const targetPaths = new Set();
      for (const docPath of paths) {
        if (seenPaths.has(docPath)) {
          skipped.push({ path: docPath, reason: 'duplicate_input' });
          continue;
        }
        seenPaths.add(docPath);
        const existing = getDocById(db, docPath);
        if (!existing) throw new Error(`wiki_doc_not_found:${docPath}`);
        if (existing.layer !== targetLayer) {
          throw new Error(`wiki_bulk_move_layer_mismatch:${existing.path}:${targetFolder}`);
        }
        const nextPath = bulkWikiMovePath(existing, targetFolder);
        if (nextPath === existing.path) {
          skipped.push({ path: existing.path, reason: 'same_folder' });
          continue;
        }
        if (targetPaths.has(nextPath)) throw new Error(`wiki_bulk_move_target_conflict:${nextPath}`);
        targetPaths.add(nextPath);
        moved.push(moveDocRow(db, existing.id, {
          newPath: nextPath,
          title: existing.title,
          type: existing.type,
          category: existing.category,
          sortOrder: existing.sort_order
        }, { searchProjectionEnabled, wikiBacklinkSizes }));
      }
      appendEvent(db, 'doc_bulk_move', '', `Bulk moved ${moved.length} docs to ${targetFolder}`, {
        path: targetFolder,
        target_folder: targetFolder,
        moved_docs: moved.length,
        skipped_docs: skipped.length
      });
      if (targetLayer === 'wiki' && moved.length) {
        rebuildWikiIndex(db);
        appendLog(db, 'edit', targetFolder, [`Moved ${moved.length} Wiki pages.`]);
      }
      return {
        ok: true,
        layer: targetLayer,
        targetFolder,
        moved,
        skipped,
        movedCount: moved.length,
        skippedCount: skipped.length
      };
    });
    return tx();
  });
  if (searchProjectionEnabled && Number(out?.movedCount || 0) > 0 && targetLayer === 'wiki') {
    scheduleSearchProjectionDrain(dataRoot, { limit: Math.max(100, Number(out.movedCount || 0) + 1), delayMs: 25 }, cfg);
  }
  return out;
}

function reorderWikiDocs(dataRoot, input: any = {}, config = {}) {
  const cfg = normalizeConfig(config);
  const searchProjectionEnabled = shouldScheduleSearchProjectionForConfig(cfg);
  const items = Array.isArray(input.items) ? input.items : [];
  const out = withDb(dataRoot, cfg, (db) => {
    const tx = db.transaction(() => {
      const updated = [];
      for (const item of items) {
        const id = String(item.id || item.path || '').trim();
        if (!id) continue;
        const existing = getDocById(db, id);
        if (!existing || existing.layer !== 'wiki') continue;
        const sortOrder = Number(item.sort_order ?? item.sortOrder ?? existing.sort_order ?? 0);
        const category = Object.prototype.hasOwnProperty.call(item, 'category')
          ? String(item.category || '').trim()
          : String(existing.category || '');
        const row = {
          ...existing,
          category,
          sort_order: Number.isFinite(sortOrder) ? Math.max(0, Math.floor(sortOrder)) : 0,
          revision: Number(existing.revision || 1) + 1,
          updated_at: isoNow()
        };
        db.prepare(
          `UPDATE wiki_docs
           SET category = @category, sort_order = @sort_order, revision = @revision,
               updated_at = @updated_at
           WHERE id = @id`
        ).run(row);
        appendEvent(db, 'doc_reorder', existing.id, `Reordered ${existing.path}`, {
          path: existing.path,
          category: row.category,
          sort_order: row.sort_order,
          revision: row.revision
        });
        const updatedDoc = getDocById(db, existing.id);
        queueSearchIndex(db, updatedDoc, 'upsert');
        updated.push(updatedDoc);
      }
      if (updated.length) {
        rebuildWikiIndex(db);
        appendLog(db, 'edit', 'Wiki reorder', [`Reordered ${updated.length} Wiki pages.`]);
      }
      return updated;
    });
    return tx();
  });
  if (searchProjectionEnabled && out.length > 0) {
    scheduleSearchProjectionDrain(dataRoot, { limit: Math.max(100, out.length + 1), delayMs: 25 }, cfg);
  }
  return out;
}

function deleteWikiDoc(dataRoot, id, config: any = {}) {
  const cfg = normalizeConfig(config);
  const searchProjectionEnabled = shouldScheduleSearchProjectionForConfig(cfg);
  const out = withDb(dataRoot, cfg, (db) => {
    const tx = db.transaction(() => {
      const existing = getDocById(db, id);
      if (existing && ['schema.md', 'index.md', 'log.md'].includes(existing.path)) {
        throw new Error(`wiki_system_page_delete_blocked:${existing.path}`);
      }
      const out = deleteDocRow(db, id, true, { searchProjectionEnabled });
      if (existing?.layer === 'wiki') {
        rebuildWikiIndex(db);
        appendLog(db, 'edit', existing.title, [`Deleted ${existing.path}.`]);
      }
      return out;
    });
    return tx();
  });
  scheduleSearchProjectionDrain(dataRoot, { limit: 100, preferDocId: out?.id }, cfg);
  return out;
}

function deleteWikiDocs(dataRoot, input: any = {}, config: any = {}) {
  const cfg = normalizeConfig(config);
  const searchProjectionEnabled = shouldScheduleSearchProjectionForConfig(cfg);
  const rawPaths = Array.isArray(input.paths) ? input.paths : Array.isArray(input.items) ? input.items : [];
  const paths = rawPaths
    .map((item) => String(item?.path || item?.id || item || '').trim())
    .filter(Boolean)
    .slice(0, 500);
  if (!paths.length) throw new Error('wiki_bulk_delete_paths_required');
  const out = withDb(dataRoot, cfg, (db) => {
    const tx = db.transaction(() => {
      const deleted = [];
      const skipped = [];
      const seenPaths = new Set();
      const deleteStatements = createDocDeleteStatements(db);
      for (const docPath of paths) {
        if (seenPaths.has(docPath)) {
          skipped.push({ path: docPath, reason: 'duplicate_input' });
          continue;
        }
        seenPaths.add(docPath);
        const existing = getDocById(db, docPath);
        if (!existing) throw new Error(`wiki_doc_not_found:${docPath}`);
        if (existing.layer !== 'wiki') throw new Error(`wiki_bulk_delete_layer_mismatch:${existing.path}`);
        if (['schema.md', 'index.md', 'log.md'].includes(existing.path)) {
          throw new Error(`wiki_system_page_delete_blocked:${existing.path}`);
        }
        deleted.push(deleteDocRow(db, existing.id, true, { searchProjectionEnabled, deleteStatements }));
      }
      appendEvent(db, 'doc_bulk_delete', '', `Bulk deleted ${deleted.length} docs`, {
        deleted_docs: deleted.length,
        skipped_docs: skipped.length
      });
      if (deleted.length) {
        rebuildWikiIndex(db);
        appendLog(db, 'edit', 'Bulk delete', [`Deleted ${deleted.length} Wiki pages.`]);
      }
      return {
        ok: true,
        layer: 'wiki',
        deleted,
        skipped,
        deletedCount: deleted.length,
        skippedCount: skipped.length
      };
    });
    return tx();
  });
  if (searchProjectionEnabled && Number(out?.deletedCount || 0) > 0) {
    scheduleSearchProjectionDrain(dataRoot, { limit: Math.max(100, Number(out.deletedCount || 0) + 1), delayMs: 25 }, cfg);
  }
  return out;
}

function shouldScheduleSearchProjectionForConfig(cfg: any = {}) {
  return String(cfg.searchSyncMode || 'manual') === 'after_commit';
}

// Legacy persistence/materialization: retained for existing data and compatibility tests; no Source management IPC.
function addRawSource(dataRoot, input: any = {}, config = {}) {
  const cfg = normalizeConfig(config);
  const title = String(input.title || titleFromMarkdown(input.bodyMarkdown || input.body_markdown, 'Raw Source')).trim();
  const body = String(input.bodyMarkdown || input.body_markdown || input.text || '');
  if (body.length > Number(cfg.maxRawSourceChars || DEFAULT_WIKI_CONFIG.maxRawSourceChars)) {
    return { status: 'split_required', candidates: suggestSplit({ bodyMarkdown: body }) };
  }
  return createWikiDoc(dataRoot, {
    layer: 'raw',
    type: 'source',
    title,
    path: normalizePath(input.path, title, 'raw', 'source'),
    source_uri: String(input.sourceUri || input.source_uri || ''),
    body_markdown: body,
    summary: String(input.summary || title),
    tags: input.tags || [],
    immutable: 1,
    source_revision: 1,
    changeSummary: input.changeSummary || input.change_summary || 'create source revision 1',
    editOrigin: input.editOrigin || input.edit_origin || 'source_create'
  }, cfg);
}

function suggestSplit(input: any = {}) {
  const body = String(input.bodyMarkdown || input.body_markdown || input.text || '');
  const lines = body.split(/\r?\n/);
  const headings = [];
  lines.forEach((line, index) => {
    if (/^#{1,3}\s+/.test(line)) headings.push({ line: index + 1, title: line.replace(/^#{1,3}\s+/, '').trim() });
  });
  if (!headings.length) {
    const size = 12000;
    const parts = [];
    for (let i = 0; i < body.length; i += size) {
      parts.push({ title: `Part ${parts.length + 1}`, startOffset: i, endOffset: Math.min(body.length, i + size) });
    }
    return parts;
  }
  return headings.map((heading, index) => ({
    title: heading.title || `Part ${index + 1}`,
    startLine: heading.line,
    endLine: headings[index + 1] ? headings[index + 1].line - 1 : lines.length
  }));
}

// Legacy persistence/materialization: retained for existing data and compatibility tests; no Source management IPC.
function replaceRawSource(dataRoot, input: any = {}, config = {}) {
  const cfg = normalizeConfig(config);
  const nextBody = String(input.bodyMarkdown || input.body_markdown || '');
  if (nextBody.length > Number(cfg.maxRawSourceChars || DEFAULT_WIKI_CONFIG.maxRawSourceChars)) {
    return { status: 'split_required', candidates: suggestSplit({ bodyMarkdown: nextBody }) };
  }
  const out = withDb(dataRoot, config, (db) => {
    const tx = db.transaction(() => {
      const sourcePath = String(input.path || '').trim();
      if (!sourcePath) throw new Error('source_path_required');
      const existing = getDocByPath(db, sourcePath);
      if (!existing || existing.layer !== 'raw') throw new Error(`raw_source_not_found:${sourcePath}`);
      const expectedSourceRevision = Number(input.expectedSourceRevision ?? input.expected_source_revision ?? 0) || 0;
      const baseContentHash = String(input.baseContentHash || input.base_content_hash || '').trim();
      if ((expectedSourceRevision && expectedSourceRevision !== Number(existing.source_revision || 1)) ||
          (baseContentHash && baseContentHash !== String(existing.content_hash || ''))) {
        throw new Error(`raw_source_conflict:${sourcePath}`);
      }
      const nextRevision = Number(existing.source_revision || 1) + 1;
      const row = updateDocRow(db, existing.id, {
        title: String(input.title || existing.title || titleFromMarkdown(input.bodyMarkdown || input.body_markdown, 'Raw Source')),
        source_uri: String(input.sourceUri || input.source_uri || existing.source_uri || ''),
        body_markdown: nextBody,
        summary: String(input.summary || existing.summary || ''),
        tags: Array.isArray(input.tags)
          ? input.tags
          : (() => {
              try { return JSON.parse(existing.tags_json || '[]'); } catch { return []; }
            })(),
        source_revision: nextRevision,
        status: 'active',
        freshness_status: 'current',
        management_mode: 'source'
      }, {
        allowRawUpdate: true,
        searchProjectionEnabled: false,
        changeSummary: String(input.changeSummary || input.change_summary || `source revision ${nextRevision}`),
        revisionOrigin: String(input.editOrigin || input.edit_origin || 'source_replace')
      });
      const staleEvidence = db.prepare(
        `SELECT DISTINCT wiki_doc_id AS doc_id FROM wiki_source_links
         WHERE raw_path = ? AND (raw_revision != ? OR raw_hash != ?)
         UNION
         SELECT DISTINCT doc_id FROM wiki_evidence
         WHERE source_path = ? AND (source_revision != ? OR source_hash != ?)`
      ).all(sourcePath, row.source_revision, row.content_hash, sourcePath, row.source_revision, row.content_hash);
      const markStale = db.prepare("UPDATE wiki_docs SET status = 'active', freshness_status = 'needs_refresh', updated_at = ? WHERE id = ? AND freshness_status != 'conflict'");
      const staleAt = isoNow();
      for (const item of staleEvidence) {
        markStale.run(staleAt, item.doc_id);
        const staleDoc = getDocById(db, item.doc_id);
        if (staleDoc) queueSearchIndex(db, staleDoc, 'upsert', { requiredMask: 9 });
      }
      appendEvent(db, 'source_replace', row.id, `Replaced ${sourcePath}`, {
        path: sourcePath,
        source_revision: nextRevision,
        stale_docs: staleEvidence.length
      });
      appendLog(db, 'ingest', row.title, [
        `Saved source revision ${nextRevision}: [[${sourcePath}]].`,
        `${staleEvidence.length} linked Wiki pages require refresh.`
      ]);
      return { ...row, stale_docs: staleEvidence.length };
    });
    return tx();
  });
  scheduleSearchProjectionAfterWrite(dataRoot, cfg, out);
  return out;
}

function firstSentences(text, max = 2) {
  const sentences = normalizeBodyText(text).split(/(?<=[.!?。！？])\s+/).filter(Boolean);
  return sentences.slice(0, max).join(' ').slice(0, 700) || normalizeBodyText(text).slice(0, 700);
}

function contextDoc(row, maxChars = 2400) {
  if (!row) return null;
  return {
    id: row.id,
    path: row.path,
    layer: row.layer,
    type: row.type,
    title: row.title,
    summary: row.summary,
    revision: Number(row.revision || 1),
    sourceRevision: Number(row.source_revision || 1),
    contentHash: row.content_hash,
    bodyMarkdown: String(row.body_markdown || '').slice(0, maxChars),
    bodyText: String(row.body_text || normalizeBodyText(row.body_markdown || '')).slice(0, maxChars)
  };
}

function buildMaterializeContext(db, raw, cfg, input: any = {}) {
  const schema = getDocByPath(db, 'schema.md');
  const linkedWikiRows = db.prepare(
    `SELECT d.* FROM wiki_source_links sl
     JOIN wiki_docs d ON d.id = sl.wiki_doc_id
     WHERE sl.raw_path = ? AND d.layer = 'wiki' AND d.status = 'active'
     ORDER BY CASE WHEN d.type = 'source_summary' OR d.path LIKE 'wiki/sources/%' THEN 0 ELSE 1 END,
              sl.updated_at DESC, d.path ASC`
  ).all(raw.path);
  const linkedWikiIds = linkedWikiRows.map((row) => row.id);
  const relatedSourceRows = [];
  if (linkedWikiIds.length) {
    for (const batch of chunks(linkedWikiIds, 400)) {
      const marks = batch.map(() => '?').join(', ');
      relatedSourceRows.push(...db.prepare(
        `SELECT DISTINCT raw.* FROM wiki_source_links sl
         JOIN wiki_docs raw ON raw.path = sl.raw_path AND raw.layer = 'raw'
         WHERE sl.wiki_doc_id IN (${marks}) AND sl.raw_path != ?
         ORDER BY raw.updated_at DESC, raw.path ASC`
      ).all(...batch, raw.path));
    }
  }
  const primary = linkedWikiRows.find((row) => row.type === 'source_summary' || row.path.startsWith('wiki/sources/')) || null;
  const linkedWiki = budgetContextRows(linkedWikiRows, 20000, 7000);
  const relatedSources = budgetContextRows(relatedSourceRows.slice(0, 12), 10000, 3500);
  const related = [...linkedWiki, ...relatedSources].filter(Boolean);
  const rawBody = String(raw.body_markdown || '');
  const sourceBlockSet = materializeMarkdownBlocks(rawBody);
  return {
    trace: ['schema', linkedWikiRows.length ? 'linked_wiki' : '', relatedSourceRows.length ? 'related_sources' : '', 'raw'].filter(Boolean),
    schema: budgetContextDoc(schema, 8000),
    raw: budgetContextDoc(raw, 48000),
    rawRecord: { ...raw },
    sourceBlocks: sourceBlockSet.blocks,
    sourcePrefix: sourceBlockSet.prefix,
    // Keep the coverage/evidence seam compatible while source blocks replace
    // the former line-sized source units.
    sourceUnits: sourceBlockSet.blocks,
    rawFullBodyMarkdown: rawBody,
    rawFullBodyText: String(raw.body_text || normalizeBodyText(rawBody)),
    linkedWiki,
    relatedSources,
    primaryTarget: primary ? {
      id: primary.id,
      path: primary.path,
      type: primary.type,
      title: primary.title,
      contentHash: primary.content_hash,
      revision: Number(primary.revision || 1),
      managementMode: primary.management_mode || 'hybrid'
    } : null,
    primaryTargetBodyMarkdown: primary ? String(primary.body_markdown || '') : '',
    related,
    relatedPaths: related.map((row) => row.path).filter(Boolean)
  };
}

function truncateUtf8(value, maxBytes) {
  const text = String(value || '');
  const limit = Math.max(0, Number(maxBytes || 0));
  if (!limit || Buffer.byteLength(text, 'utf8') <= limit) return text;
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (Buffer.byteLength(text.slice(0, mid), 'utf8') <= limit) low = mid;
    else high = mid - 1;
  }
  return `${text.slice(0, low).replace(/\s+$/g, '')}\n...`;
}

function budgetContextDoc(row, maxBytes = 4000) {
  if (!row) return null;
  const bodyBudget = Math.max(256, Number(maxBytes || 4000) - 800);
  return {
    id: row.id,
    path: row.path,
    layer: row.layer,
    type: row.type,
    title: truncateUtf8(row.title, 300),
    summary: truncateUtf8(row.summary, 700),
    revision: Number(row.revision || 1),
    sourceRevision: Number(row.source_revision || 1),
    contentHash: row.content_hash,
    bodyMarkdown: truncateUtf8(row.body_markdown || '', bodyBudget),
    bodyText: truncateUtf8(row.body_text || normalizeBodyText(row.body_markdown || ''), 400)
  };
}

function budgetContextRows(rows, totalBytes, maxItemBytes) {
  const out = [];
  let remaining = Math.max(0, Number(totalBytes || 0));
  for (const row of Array.isArray(rows) ? rows : []) {
    if (remaining < 512) break;
    const budget = Math.min(remaining, Math.max(512, Number(maxItemBytes || remaining)));
    const doc = budgetContextDoc(row, budget);
    const used = Buffer.byteLength(JSON.stringify(doc), 'utf8');
    if (used > remaining && out.length) break;
    out.push(doc);
    remaining -= used;
  }
  return out;
}

function rawRevisionDiffExcerpt(previousBody, currentBody, maxBytes = 6000) {
  const previous = String(previousBody || '');
  const current = String(currentBody || '');
  let prefix = 0;
  const maxPrefix = Math.min(previous.length, current.length);
  while (prefix < maxPrefix && previous[prefix] === current[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < previous.length - prefix && suffix < current.length - prefix &&
    previous[previous.length - 1 - suffix] === current[current.length - 1 - suffix]
  ) suffix += 1;
  const half = Math.max(512, Math.floor(Number(maxBytes || 6000) / 2));
  const previousStart = Math.max(0, prefix - 500);
  const previousEnd = Math.min(previous.length, Math.max(prefix + 500, previous.length - suffix + 500));
  const currentStart = Math.max(0, prefix - 500);
  const currentEnd = Math.min(current.length, Math.max(prefix + 500, current.length - suffix + 500));
  return {
    commonPrefixChars: prefix,
    commonSuffixChars: suffix,
    previousExcerpt: truncateUtf8(previous.slice(previousStart, previousEnd), half),
    currentExcerpt: truncateUtf8(current.slice(currentStart, currentEnd), half)
  };
}

function contextMeta(context) {
  return {
    trace: Array.isArray(context?.trace) ? context.trace : [],
    relatedPaths: Array.isArray(context?.relatedPaths) ? context.relatedPaths : [],
    primaryTarget: context?.primaryTarget || null,
    sourceUnitCount: Array.isArray(context?.sourceUnits) ? context.sourceUnits.length : 0,
    sourceRevision: Number(context?.raw?.sourceRevision || 1)
  };
}

function parseStructuredResponse(value, label) {
  if (value == null || value === '') return null;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      throw new Error(`invalid_${label}_json`);
    }
  }
  if (Array.isArray(value)) return { changes: value };
  if (typeof value === 'object') return value;
  throw new Error(`invalid_${label}_response`);
}

function pickStructuredResponse(input: any = {}, label, keys) {
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(input, key)) continue;
    const provider = key.toLowerCase().includes('fixture')
      ? 'fixture'
      : key.toLowerCase().includes('llm') || key.toLowerCase().includes('provider')
        ? 'llm'
        : 'structured';
    return { provider, response: parseStructuredResponse(input[key], label) };
  }
  return { provider: 'fallback', response: null };
}

function valueByAliases(obj, aliases) {
  const source = asObject(obj);
  for (const key of aliases) {
    if (Object.prototype.hasOwnProperty.call(source, key)) return source[key];
  }
  return undefined;
}

function normalizeWikiClaims(input, bodyMarkdown) {
  const rows = Array.isArray(input) ? input : extractClaims(bodyMarkdown);
  return rows.map((row, index) => {
    const claimId = String(row.claim_id || row.claimId || row.id || `claim-${index + 1}`).trim();
    const text = String(row.claim_text || row.text || row.summary || '').trim();
    if (!claimId || !text) return null;
    return {
      claimId,
      text,
      type: String(row.claim_type || row.type || 'assertion'),
      confidence: Number.isFinite(Number(row.confidence)) ? Number(row.confidence) : 1,
      status: String(row.status || 'active'),
      sourceUnitIds: Array.from(new Set(
        (Array.isArray(row.sourceUnitIds || row.source_unit_ids)
          ? (row.sourceUnitIds || row.source_unit_ids)
          : [])
          .map((value) => String(value || '').trim())
          .filter(Boolean)
      )),
      bodyExcerpt: String(row.bodyExcerpt || row.body_excerpt || '').trim().slice(0, 600)
    };
  }).filter(Boolean);
}

function normalizeWikiEvidence(input, raw, bodyMarkdown) {
  const rows = Array.isArray(input) ? input : extractEvidence(bodyMarkdown);
  return rows.map((row, index) => {
    const claimId = String(row.claim_id || row.claimId || '').trim();
    const evidenceId = String(row.evidence_id || row.evidenceId || row.id || `ev-${index + 1}`).trim();
    const sourcePath = String(row.source_path || row.sourcePath || raw?.path || '').trim();
    if (!claimId || !evidenceId || !sourcePath) return null;
    const pointsAtRaw = raw && sourcePath === raw.path;
    const quoteOffset = Number(row.quote_offset ?? row.quoteOffset);
    const quoteLength = Number(row.quote_length ?? row.quoteLength);
    return {
      claimId,
      evidenceId,
      sourcePath,
      sourceRevision: Number(row.source_revision || row.sourceRevision || (pointsAtRaw ? raw.source_revision : 1) || 1),
      sourceHash: String(row.source_hash || row.sourceHash || (pointsAtRaw ? raw.content_hash : '') || ''),
      usageType: String(row.usage_type || row.usageType || 'evidence'),
      citationLabel: String(row.citation_label || row.citationLabel || ''),
      locator: String(row.locator || 'body'),
      quoteOffset: Number.isFinite(quoteOffset) ? quoteOffset : 0,
      quoteLength: Number.isFinite(quoteLength) ? quoteLength : Math.min(String(raw?.body_text || '').length, 240),
      quote: String(row.evidence_quote || row.quote || row.evidenceQuote || (pointsAtRaw ? String(raw.body_text || '').slice(0, 240) : '')),
      confidence: Number.isFinite(Number(row.confidence)) ? Number(row.confidence) : 1
    };
  }).filter(Boolean);
}

function inferMaterializeTags(raw, change: any = {}) {
  const fromRaw = tagsFromRow(raw);
  const pathText = String(change.path || '').toLowerCase();
  const typeTags = [];
  if (pathText.startsWith('wiki/sources/')) typeTags.push('source-summary');
  else if (pathText.startsWith('wiki/concepts/')) typeTags.push('concept');
  else if (pathText.startsWith('wiki/entities/')) typeTags.push('entity');
  else if (pathText.startsWith('wiki/syntheses/')) typeTags.push('synthesis');
  const titleTerms = String(`${change.title || ''} ${change.summary || ''}`)
    .match(/[A-Za-z0-9가-힣][A-Za-z0-9가-힣_.-]{2,40}/g) || [];
  return uniqueTags([...fromRaw, ...typeTags, ...titleTerms.slice(0, 3)], 8);
}

function assertSupportedMaterializeClaims(change) {
  if (change.path.startsWith('wiki/queries/')) return;
  const evidenceClaimIds = new Set(change.evidence.map((row) => row.claimId));
  for (const claim of change.claims) {
    if (String(claim.status || 'active') === 'unsupported') continue;
    if (!evidenceClaimIds.has(claim.claimId)) {
      throw new Error(`invalid_materialize_response:evidence_required:${change.path}:${claim.claimId}`);
    }
  }
}

function looksLikeSingleMaterializeChange(value) {
  const obj = asObject(value);
  return Boolean(
    valueByAliases(obj, ['bodyMarkdown', 'body_markdown', 'markdown'])
      || valueByAliases(obj, ['path', 'targetPath', 'target_path'])
      || valueByAliases(obj, ['title'])
      || valueByAliases(obj, ['summary'])
  );
}

function materializeResponseChanges(response) {
  if (Array.isArray(response)) return response;
  const obj = asObject(response);
  if (Array.isArray(obj.changes)) return obj.changes;
  if (obj.document && typeof obj.document === 'object') return [obj.document];
  if (looksLikeSingleMaterializeChange(obj)) return [obj];
  return [];
}

function defaultMaterializeTargetPath(raw, change: any = {}) {
  const title = String(valueByAliases(change, ['title']) || '').trim();
  const bodyMarkdown = String(valueByAliases(change, ['bodyMarkdown', 'body_markdown', 'markdown']) || '').trim();
  const fallbackTitle = title || titleFromMarkdown(bodyMarkdown, raw?.title || raw?.path || 'Source Summary');
  return assertSafeWikiPath(`wiki/sources/${slugify(fallbackTitle || raw?.path || 'source-summary')}.md`);
}

const GENERIC_MATERIALIZE_PATH_SLUGS = new Set([
  'doc',
  'document',
  'page',
  'source',
  'source-summary',
  'unknown',
  'untitled'
]);

function wikiPathSlug(docPath) {
  return path.posix.basename(String(docPath || ''), '.md').toLowerCase();
}

function materializeTargetPath(raw, change: any = {}) {
  const requestedTargetPath = String(valueByAliases(change, ['path', 'targetPath', 'target_path']) || '').trim();
  const fallbackPath = defaultMaterializeTargetPath(raw, change);
  if (!requestedTargetPath) return fallbackPath;
  const targetPath = assertSafeWikiPath(requestedTargetPath);
  const requestedSlug = wikiPathSlug(targetPath);
  const fallbackSlug = wikiPathSlug(fallbackPath);
  if (GENERIC_MATERIALIZE_PATH_SLUGS.has(requestedSlug) && !GENERIC_MATERIALIZE_PATH_SLUGS.has(fallbackSlug)) {
    return fallbackPath;
  }
  return targetPath;
}

function materializeEvidenceSourceText(raw) {
  return String(raw?.body_markdown || raw?.body_text || '');
}

function materializeEvidenceRelevant(claimText, quote) {
  const terms = materializeEvidenceTerms(claimText);
  if (!terms.length) return true;
  const normalizedQuote = String(quote || '').toLowerCase();
  return terms.some((term) => normalizedQuote.includes(term));
}

function deriveMaterializeEvidenceQuote(raw, claimText, allowFallback = false) {
  const sourceText = materializeEvidenceSourceText(raw);
  const candidates = sourceText
    .split(/(?:\r?\n){2,}|(?<=[.!?。！？])\s+/)
    .map((part) => part.trim())
    .filter((part) => part && !/^#{1,6}\s/.test(part));
  const terms = materializeEvidenceTerms(claimText);
  let best = '';
  let bestScore = 0;
  for (const candidate of candidates) {
    const lower = candidate.toLowerCase();
    const score = terms.reduce((sum, term) => sum + (lower.includes(term) ? 1 : 0), 0);
    if (score > bestScore || (score === bestScore && score > 0 && candidate.length < best.length)) {
      best = candidate;
      bestScore = score;
    }
  }
  if (bestScore > 0) return best.slice(0, 600);
  if (!allowFallback) return '';
  return String(candidates[0] || sourceText).slice(0, 600);
}

function defaultRawEvidence(raw, claimId, claimText = '', options: any = {}) {
  const sourceText = materializeEvidenceSourceText(raw);
  const preferredQuote = String(options.preferredQuote || '').trim();
  const quote = preferredQuote && sourceText.includes(preferredQuote)
    ? preferredQuote
    : deriveMaterializeEvidenceQuote(raw, claimText, options.allowFallback === true);
  if (!quote) throw new Error(`invalid_materialize_response:evidence_quote_required:${claimId}`);
  const quoteOffset = Math.max(0, sourceText.indexOf(quote));
  return {
    claimId,
    evidenceId: `ev-${claimId}`,
    sourcePath: String(raw?.path || ''),
    sourceRevision: Number(raw?.source_revision || raw?.sourceRevision || 1),
    sourceHash: String(raw?.content_hash || raw?.contentHash || ''),
    usageType: 'evidence',
    citationLabel: String(raw?.title || raw?.path || ''),
    locator: 'body',
    quoteOffset,
    quoteLength: quote.length,
    quote,
    confidence: 0.7
  };
}

function bindMaterializeEvidenceToRawSource(change, raw, context: any = {}) {
  if (change.changeType === 'delete' || !raw?.path) return change;
  const sourceUnitById = new Map((Array.isArray(context?.sourceUnits) ? context.sourceUnits : [])
    .map((unit) => [String(unit?.unitId || ''), unit])
    .filter(([unitId]) => unitId));
  const evidenceByClaimId = new Map((Array.isArray(change.evidence) ? change.evidence : [])
    .map((row) => [String(row?.claimId || row?.claim_id || '').trim(), row])
    .filter(([claimId]) => claimId));
  const evidence = (Array.isArray(change.claims) ? change.claims : [])
    .filter((claim) => String(claim?.status || 'active') !== 'unsupported')
    .map((claim) => {
      const claimId = String(claim?.claimId || claim?.claim_id || '').trim();
      if (!claimId) return null;
      const existing: any = evidenceByClaimId.get(claimId) || {};
      const sourceText = materializeEvidenceSourceText(raw);
      const existingQuote = String(existing.quote || existing.evidenceQuote || existing.evidence_quote || '').trim();
      const normalizedSource = normalizeBodyText(sourceText).replace(/\s+/g, ' ').trim();
      const normalizedQuote = normalizeBodyText(existingQuote).replace(/\s+/g, ' ').trim();
      const existingQuoteValid = Boolean(
        existingQuote
        && (sourceText.includes(existingQuote) || (normalizedQuote && normalizedSource.includes(normalizedQuote)))
        && materializeEvidenceRelevant(claim.text || claim.claimText || claim.claim_text, existingQuote)
      );
      const linkedUnits = (Array.isArray(claim.sourceUnitIds || claim.source_unit_ids)
        ? (claim.sourceUnitIds || claim.source_unit_ids)
        : [])
        .map((unitId) => sourceUnitById.get(String(unitId || '')))
        .filter(Boolean);
      const preferredQuote = linkedUnits.length ? String(linkedUnits[0]?.text || '').trim().slice(0, 1800) : '';
      const systemEvidence = defaultRawEvidence(
        raw,
        claimId,
        claim.text || claim.claimText || claim.claim_text || '',
        { allowFallback: existingQuoteValid, preferredQuote }
      );
      const quote = preferredQuote || (existingQuoteValid ? existingQuote : systemEvidence.quote);
      const quoteOffset = Math.max(0, sourceText.indexOf(quote));
      return {
        ...systemEvidence,
        evidenceId: String(existing.evidenceId || existing.evidence_id || systemEvidence.evidenceId),
        usageType: String(existing.usageType || existing.usage_type || systemEvidence.usageType),
        citationLabel: String(existing.citationLabel || existing.citation_label || systemEvidence.citationLabel),
        locator: validEvidenceLocator(existing.locator, raw) ? String(existing.locator) : systemEvidence.locator,
        quoteOffset,
        quoteLength: quote.length,
        quote,
        confidence: Number.isFinite(Number(existing.confidence)) ? Number(existing.confidence) : systemEvidence.confidence
      };
    })
    .filter(Boolean);
  return { ...change, evidence };
}

function ensureSingleMaterializeEvidence(change, raw, context: any = {}) {
  if (change.changeType === 'delete' || !raw?.path || change.claims.length) return change;
  if (!materializeEvidenceSourceText(raw).trim()) return change;
  const slug = slugify(change.title || change.path || raw.title || raw.path, 'source-summary');
  const claimId = `claim-${slug}-summary`;
  const text = change.summary || firstSentences(change.bodyMarkdown, 1) || change.title;
  return {
    ...change,
    claims: [{
      claimId,
      text,
      type: 'summary',
      confidence: 0.7,
      status: 'active',
      sourceUnitIds: (Array.isArray(context?.sourceUnits) ? context.sourceUnits : []).slice(0, 1).map((unit) => unit.unitId)
    }],
    evidence: [defaultRawEvidence(raw, claimId, text, { allowFallback: true })]
  };
}

function materializePlanText(value, maxChars = 240) {
  return String(value || '').replace(/^\s*#{1,6}\s+/, '').replace(/\s+/g, ' ').trim().slice(0, maxChars);
}

function normalizeMaterializePlanSections(planValue, context: any = {}) {
  const plan = asObject(planValue);
  const blocks = Array.isArray(context.sourceBlocks) ? context.sourceBlocks : [];
  const blockIds = blocks.map((block) => String(block.blockId || block.unitId || '')).filter(Boolean);
  const indexById = new Map(blockIds.map((blockId, index) => [blockId, index]));
  const rawSections = Array.isArray(plan.sections) ? plan.sections.map(asObject) : [];
  if (!blocks.length) return { valid: rawSections.length === 0, sections: [], reason: rawSections.length ? 'empty_source_has_sections' : '' };
  if (!rawSections.length) return { valid: false, sections: [], reason: 'sections_required' };

  const usesBoundaries = rawSections.every((section) => String(valueByAliases(section, ['startBlockId', 'start_block_id', 'blockId', 'block_id']) || '').trim());
  const usesLists = rawSections.every((section) => Array.isArray(valueByAliases(section, ['blockIds', 'block_ids', 'sourceBlockIds', 'source_block_ids'])));
  const normalized = [];
  if (usesBoundaries) {
    for (const section of rawSections) {
      normalized.push({
        heading: materializePlanText(section.heading || section.title, 120),
        startBlockId: String(valueByAliases(section, ['startBlockId', 'start_block_id', 'blockId', 'block_id']) || '').trim()
      });
    }
  } else if (usesLists) {
    const flattened = [];
    for (const section of rawSections) {
      const ids = (valueByAliases(section, ['blockIds', 'block_ids', 'sourceBlockIds', 'source_block_ids']) || [])
        .map((value) => String(value || '').trim())
        .filter(Boolean);
      if (!ids.length) return { valid: false, sections: [], reason: 'empty_section' };
      flattened.push(...ids);
      normalized.push({
        heading: materializePlanText(section.heading || section.title, 120),
        startBlockId: ids[0]
      });
    }
    if (flattened.length !== blockIds.length || flattened.some((blockId, index) => blockId !== blockIds[index])) {
      return { valid: false, sections: [], reason: 'block_list_not_exact_original_order' };
    }
  } else {
    return { valid: false, sections: [], reason: 'mixed_or_invalid_section_shape' };
  }

  const seen = new Set();
  let previousIndex = -1;
  for (const section of normalized) {
    const blockIndex = indexById.get(section.startBlockId);
    if (blockIndex == null) return { valid: false, sections: [], reason: 'unknown_block_id' };
    if (seen.has(section.startBlockId)) return { valid: false, sections: [], reason: 'duplicate_block_id' };
    if (Number(blockIndex) <= previousIndex) return { valid: false, sections: [], reason: 'non_monotonic_block_order' };
    seen.add(section.startBlockId);
    previousIndex = Number(blockIndex);
  }
  if (normalized[0]?.startBlockId !== blockIds[0]) {
    return { valid: false, sections: [], reason: 'first_section_must_start_at_first_block' };
  }
  return { valid: true, sections: normalized, reason: '' };
}

function assembleMaterializePlanBody(context, normalizedPlan) {
  const rawBody = String(context.rawFullBodyMarkdown || '');
  if (!normalizedPlan.valid) return rawBody;
  const blockById = new Map((Array.isArray(context.sourceBlocks) ? context.sourceBlocks : [])
    .map((block) => [String(block.blockId || block.unitId || ''), block])
    .filter(([blockId]) => blockId));
  const insertions = [];
  for (const section of normalizedPlan.sections) {
    const block: any = blockById.get(section.startBlockId);
    const heading = materializePlanText(section.heading, 120);
    if (!block || !heading || block.kind === 'heading' || block.kind === 'frontmatter') continue;
    const offset = Math.max(0, Math.min(rawBody.length, Number(block.startOffset || 0)));
    if (offset === 0 && rawBody.charCodeAt(0) === 0xFEFF) continue;
    const before = offset > 0 && rawBody[offset - 1] !== '\n' ? '\n\n' : '';
    insertions.push({ offset, markdown: `${before}## ${heading}\n\n` });
  }
  let body = rawBody;
  for (const insertion of insertions.sort((a, b) => b.offset - a.offset)) {
    body = `${body.slice(0, insertion.offset)}${insertion.markdown}${body.slice(insertion.offset)}`;
  }
  return body;
}

function materializeBlockIsTopLevelHeading(block) {
  if (String(block?.kind || '') !== 'heading') return false;
  const markdown = String(block?.markdown || '').replace(/^\uFEFF/, '');
  return /^ {0,3}#(?:[ \t]+|$)/.test(markdown)
    || /(?:^|\r?\n) {0,3}=+\s*(?:\r?\n)?$/.test(markdown);
}

function formatMaterializePlanDocument(sourceBody, context, title, summary) {
  const body = String(sourceBody || '');
  const blocks = Array.isArray(context.sourceBlocks) ? context.sourceBlocks : [];
  const hasFrontmatter = blocks.some((block) => String(block?.kind || '') === 'frontmatter');
  const hasTopLevelHeading = blocks.some(materializeBlockIsTopLevelHeading);
  if (context.primaryTarget || body.startsWith('\uFEFF') || hasFrontmatter || hasTopLevelHeading) return body;

  const newline = body.includes('\r\n') ? '\r\n' : '\n';
  const lead = materializePlanText(summary, 1200).replace(/^>\s*/, '');
  const intro = [`# ${materializePlanText(title, 200) || 'Source Summary'}`];
  if (lead) intro.push('', `> ${lead}`);
  return body
    ? `${intro.join(newline)}${newline}${newline}${body}`
    : `${intro.join(newline)}${newline}`;
}

function mergeMaterializeSourceRegion(context, sourceBody) {
  const existingBody = String(context.primaryTargetBodyMarkdown || '');
  if (!existingBody) return sourceBody;
  const markerId = sha256(String(context.raw?.path || context.raw?.id || 'source')).slice(0, 12);
  const startMarker = `<!-- wiki-source:start:${markerId} -->`;
  const endMarker = `<!-- wiki-source:end:${markerId} -->`;
  const bodyText = String(sourceBody || '');
  const region = `${startMarker}\n${bodyText}${bodyText && !bodyText.endsWith('\n') ? '\n' : ''}${endMarker}`;
  const start = existingBody.indexOf(startMarker);
  const end = start >= 0 ? existingBody.indexOf(endMarker, start + startMarker.length) : -1;
  if (start >= 0 && end >= start) {
    return `${existingBody.slice(0, start)}${region}${existingBody.slice(end + endMarker.length)}`;
  }
  if (existingBody === bodyText) return region;
  const separator = existingBody.endsWith('\n\n') ? '' : existingBody.endsWith('\n') ? '\n' : '\n\n';
  return `${existingBody}${separator}${region}`;
}

function materializeResponseFromDocument(responseValue, raw, context) {
  const response = asObject(responseValue);
  const bodyMarkdown = String(valueByAliases(response, ['bodyMarkdown', 'body_markdown', 'markdown']) || '').trim();
  const title = String(response.title || titleFromMarkdown(bodyMarkdown, raw?.title || raw?.path || 'Source Summary')).trim();
  if (!title) throw new Error('invalid_materialize_response:title_required');
  if (!bodyMarkdown) throw new Error('invalid_materialize_response:body_required');
  return {
    summary: String(response.summary || firstSentences(bodyMarkdown, 1) || title).trim(),
    tags: uniqueTags(response.tags || []),
    omissions: Array.isArray(response.omissions) ? response.omissions : [],
    changes: [{
      path: context.primaryTarget?.path || defaultMaterializeTargetPath(raw, { title }),
      changeType: context.primaryTarget ? 'update' : 'create',
      type: 'source_summary',
      category: 'source_summary',
      title,
      summary: String(response.summary || firstSentences(bodyMarkdown, 1) || title).trim(),
      tags: uniqueTags(response.tags || []),
      bodyMarkdown,
      claims: Array.isArray(response.claims) ? response.claims : [],
      managementMode: 'llm_managed'
    }]
  };
}

function materializeResponseFromPlan(planValue, raw, context) {
  const plan = asObject(planValue);
  const normalizedPlan = normalizeMaterializePlanSections(plan, context);
  const rawTitle = String(raw?.title || context.raw?.title || raw?.path || context.raw?.path || 'Source Summary').trim();
  const title = materializePlanText(plan.title, 200) || rawTitle;
  const leadSummary = materializePlanText(plan.summary, 1200)
    || materializePlanText(raw?.summary || context.raw?.summary, 1200);
  const sourceBody = formatMaterializePlanDocument(
    assembleMaterializePlanBody(context, normalizedPlan),
    context,
    title,
    leadSummary
  );
  const bodyMarkdown = mergeMaterializeSourceRegion(context, sourceBody);
  const summary = leadSummary
    || firstSentences(context.rawFullBodyText || sourceBody, 1)
    || title;
  const blocks = Array.isArray(context.sourceBlocks) ? context.sourceBlocks : [];
  const claims = blocks.map((block, index) => ({
    claimId: `claim-${String(block.hash || sha256(block.markdown || block.text || '')).slice(0, 12)}-${index + 1}`,
    text: firstSentences(normalizeBodyText(block.markdown || block.text || ''), 1) || `${title} block ${index + 1}`,
    type: 'source_detail',
    confidence: 1,
    status: 'active',
    sourceUnitIds: [String(block.blockId || block.unitId || '')]
  }));
  return {
    summary,
    tags: uniqueTags(plan.tags || plan.tagList || plan.tag_list || []),
    changes: [{
      path: context.primaryTarget?.path || defaultMaterializeTargetPath(raw, { title }),
      changeType: context.primaryTarget ? 'update' : 'create',
      type: 'source_summary',
      category: 'source_summary',
      title,
      summary,
      tags: uniqueTags(plan.tags || plan.tagList || plan.tag_list || []),
      bodyMarkdown,
      claims,
      __preserveBodyWhitespace: true
    }],
    omissions: [],
    __materializePlan: {
      valid: normalizedPlan.valid,
      fallbackReason: normalizedPlan.reason || '',
      sectionCount: normalizedPlan.valid ? normalizedPlan.sections.length : 0
    }
  };
}

function normalizeMaterializeResponse(responseValue, raw, context, cfg) {
  const response = asObject(responseValue);
  const rawChanges = materializeResponseChanges(responseValue).filter(Boolean);
  if (!rawChanges.length) throw new Error('invalid_materialize_response:document_required');
  if (context?.primaryTarget) {
    const targetPath = String(context.primaryTarget.path || '');
    const targetId = String(context.primaryTarget.id || '');
    const primaryIndex = rawChanges.findIndex((item) => {
      const change = asObject(item);
      const requestedPath = String(valueByAliases(change, ['path', 'targetPath', 'target_path']) || '').trim();
      const requestedId = String(valueByAliases(change, ['targetDocId', 'target_doc_id', 'docId', 'doc_id']) || '').trim();
      if (requestedPath && requestedId && requestedPath !== targetPath && requestedId === targetId) {
        throw new Error(`invalid_materialize_response:primary_target_mismatch:${targetPath}`);
      }
      return requestedPath === targetPath || (requestedId && requestedId === targetId);
    });
    if (primaryIndex < 0) throw new Error(`invalid_materialize_response:primary_target_required:${targetPath}`);
    if (primaryIndex > 0) rawChanges.unshift(rawChanges.splice(primaryIndex, 1)[0]);
  }
  const responseTags = uniqueTags(response.tags || response.tagList || response.tag_list || response.tags_text || response.tagsText);
  const coverageRows = Array.isArray(response.coverage) ? response.coverage : [];
  const seenPaths = new Set();
  const changes = rawChanges.map((rawChange, index) => {
    const change = asObject(rawChange);
    const targetPath = index === 0 && context?.primaryTarget?.path
      ? assertSafeWikiPath(context.primaryTarget.path)
      : materializeTargetPath(raw, change);
    if (!targetPath.startsWith('wiki/')) throw new Error(`invalid_materialize_response:target_must_be_wiki:${targetPath}`);
    if (seenPaths.has(targetPath)) throw new Error(`invalid_materialize_response:duplicate_target:${targetPath}`);
    seenPaths.add(targetPath);
    const changeTypeValue = valueByAliases(change, ['changeType', 'change_type']);
    const changeType = String(changeTypeValue || '').trim();
    if (changeType && !new Set(['create', 'update', 'delete']).has(changeType)) {
      throw new Error(`invalid_materialize_response:change_type:${targetPath}`);
    }
    const effectiveChangeType = index === 0 && context?.primaryTarget ? 'update' : changeType;
    const rawBodyMarkdown = String(valueByAliases(change, ['bodyMarkdown', 'body_markdown', 'markdown']) || '');
    const preserveBodyWhitespace = change.__preserveBodyWhitespace === true;
    const bodyMarkdown = preserveBodyWhitespace ? rawBodyMarkdown : rawBodyMarkdown.trim();
    if (effectiveChangeType !== 'delete' && !bodyMarkdown.trim() && !preserveBodyWhitespace) {
      throw new Error(`invalid_materialize_response:body_required:${targetPath}`);
    }
    if (bodyMarkdown.length > maxWikiPageChars(cfg, { materialize: true })) {
      throw new Error(`wiki_page_too_large:${targetPath}`);
    }
    const claims = normalizeWikiClaims(valueByAliases(change, ['claims', 'wikiClaims', 'wiki_claims']), bodyMarkdown);
    for (const coverageRow of coverageRows) {
      const coverageTarget = String(coverageRow?.targetPath || coverageRow?.target_path || coverageRow?.path || '').trim();
      if (coverageTarget && coverageTarget !== targetPath) continue;
      const unitId = String(coverageRow?.unitId || coverageRow?.unit_id || '').trim();
      const claimIds = new Set((Array.isArray(coverageRow?.claimIds || coverageRow?.claim_ids)
        ? (coverageRow.claimIds || coverageRow.claim_ids)
        : String(coverageRow?.claimId || coverageRow?.claim_id || '').trim()
          ? [coverageRow.claimId || coverageRow.claim_id]
          : [])
        .map((value) => String(value || '').trim())
        .filter(Boolean));
      if (!unitId || !claimIds.size) continue;
      for (const claim of claims) {
        if (!claimIds.has(String(claim.claimId || ''))) continue;
        claim.sourceUnitIds = Array.from(new Set([...(claim.sourceUnitIds || []), unitId]));
      }
    }
    const evidence = normalizeWikiEvidence(valueByAliases(change, ['evidence', 'wikiEvidence', 'wiki_evidence']), raw, bodyMarkdown);
    const type = String(valueByAliases(change, ['type', 'docType', 'doc_type']) || '').trim();
    const category = String(valueByAliases(change, ['category']) || '').trim();
    let normalized = {
      path: targetPath,
      changeType: effectiveChangeType || undefined,
      type: type || (targetPath.startsWith('wiki/sources/') ? 'source_summary' : ''),
      category: category || type || (targetPath.startsWith('wiki/sources/') ? 'source_summary' : ''),
      sortOrder: Math.max(0, Math.floor(Number(valueByAliases(change, ['sortOrder', 'sort_order']) || 0) || 0)),
      title: String(valueByAliases(change, ['title']) || titleFromMarkdown(bodyMarkdown, targetPath)),
      summary: String(valueByAliases(change, ['summary']) || firstSentences(bodyMarkdown, 1)),
      bodyMarkdown,
      claims,
      evidence,
      tags: uniqueTags(valueByAliases(change, ['tags', 'tagList', 'tag_list', 'tags_text', 'tagsText'])),
      managementMode: String(valueByAliases(change, ['managementMode', 'management_mode']) || (index === 0 && context?.primaryTarget?.managementMode) || 'hybrid')
    };
    if (!normalized.tags.length) {
      normalized.tags = uniqueTags([...responseTags, ...inferMaterializeTags(raw, normalized)], 8);
    }
    normalized = ensureSingleMaterializeEvidence(normalized, raw, context);
    normalized = bindMaterializeEvidenceToRawSource(normalized, raw, context);
    assertSupportedMaterializeClaims(normalized);
    return normalized;
  });
  return {
    summary: String(response.summary || changes[0]?.summary || `Materialize ${raw.title}`).trim(),
    changes,
    omissions: (Array.isArray(response.omissions) ? response.omissions : [])
      .map((row) => ({
        unitId: String(row?.unitId || row?.unit_id || '').trim(),
        reason: String(row?.reason || '').trim().toLowerCase(),
        note: String(row?.note || row?.detail || '').trim()
      }))
      .filter((row) => row.unitId && ['boilerplate', 'duplicate', 'navigation', 'advertisement', 'unrelated'].includes(row.reason)),
    context
  };
}

function parseMaterializeJsonValue(value) {
  if (value == null || value === '') return null;
  if (Array.isArray(value)) return { changes: value };
  if (typeof value === 'object') {
    if (Array.isArray(value.changes)) return value;
    if (value.document && typeof value.document === 'object') return value;
    if (looksLikeSingleMaterializeChange(value)) return value;
    if (Object.prototype.hasOwnProperty.call(value, 'json')) return parseMaterializeJsonValue(value.json);
    if (Object.prototype.hasOwnProperty.call(value, 'input_json')) return parseMaterializeJsonValue(value.input_json);
    if (Object.prototype.hasOwnProperty.call(value, 'arguments')) return parseMaterializeJsonValue(value.arguments);
    return value;
  }
  if (typeof value !== 'string') return null;

  const raw = String(value || '').trim();
  if (!raw) return null;
  const candidates = [
    raw,
    raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
  ];
  const startObj = raw.indexOf('{');
  const endObj = raw.lastIndexOf('}');
  if (startObj >= 0 && endObj > startObj) candidates.push(raw.slice(startObj, endObj + 1));
  const startArray = raw.indexOf('[');
  const endArray = raw.lastIndexOf(']');
  if (startArray >= 0 && endArray > startArray) candidates.push(raw.slice(startArray, endArray + 1));

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      return Array.isArray(parsed) ? { changes: parsed } : parsed;
    } catch {
      // Try the next common chat-completion wrapper shape.
    }
  }
  return null;
}

function extractTextFromContentPart(part) {
  if (part == null) return '';
  if (typeof part === 'string') return part;
  if (typeof part.text === 'string') return part.text;
  if (part.text && typeof part.text.value === 'string') return part.text.value;
  if (typeof part.content === 'string') return part.content;
  if (part.output_text && typeof part.output_text === 'string') return part.output_text;
  return '';
}

function materializeCandidateValues(payload) {
  const choice = payload?.choices?.[0] || {};
  const message = choice.message || {};
  const candidates = [
    message.parsed,
    Array.isArray(message.content) ? null : message.content,
    message.function_call?.arguments,
    choice.text,
    payload?.output_text,
    payload?.response,
    payload
  ];
  if (Array.isArray(message.content)) {
    candidates.push(message.content.map(extractTextFromContentPart).filter(Boolean).join('\n'));
    candidates.push(...message.content.map((part) => parseMaterializeJsonValue(part)).filter(Boolean));
  }
  if (Array.isArray(message.tool_calls)) {
    for (const toolCall of message.tool_calls) {
      candidates.push(toolCall?.function?.arguments);
    }
  }
  if (Array.isArray(payload?.output)) {
    for (const item of payload.output) {
      candidates.push(Array.isArray(item?.content) ? null : item?.content);
      if (Array.isArray(item?.content)) {
        candidates.push(item.content.map(extractTextFromContentPart).filter(Boolean).join('\n'));
      }
    }
  }
  return candidates;
}

function materializeTextCandidates(payload) {
  const out = [];
  const push = (value) => {
    if (value == null) return;
    if (typeof value === 'string') {
      const text = value.trim();
      if (text) out.push(text);
      return;
    }
    if (Array.isArray(value)) {
      value.forEach(push);
      return;
    }
    if (typeof value === 'object') {
      const direct = extractTextFromContentPart(value);
      if (direct) out.push(direct.trim());
      push(value.content);
      push(value.text);
      push(value.value);
      push(value.output_text);
    }
  };
  materializeCandidateValues(payload).forEach(push);
  return [...new Set(out)].filter(Boolean);
}

function cleanLlmMarkdown(text) {
  const raw = String(text || '').trim();
  const fenced = raw.match(/^```(?:markdown|md)?\s*([\s\S]*?)\s*```$/i);
  return (fenced ? fenced[1] : raw).trim();
}

function cleanMalformedJsonLlmOutput(text) {
  const raw = String(text || '').trim();
  const fenced = raw.match(/^```json\s*([\s\S]*?)(?:\s*```)?$/i);
  return (fenced ? fenced[1] : raw).trim();
}

function materializeResponseFromMarkdown(text, context, options: any = {}) {
  let markdown = options.malformedJson ? cleanMalformedJsonLlmOutput(text) : cleanLlmMarkdown(text);
  const parsedFrontmatter = parseMarkdownFrontmatter(markdown);
  const metadata: any = parsedFrontmatter.metadata || {};
  markdown = String(parsedFrontmatter.bodyMarkdown || '').trim();
  const raw = asObject(context?.raw);
  const rawPath = String(raw.path || '').trim();
  const rawTitle = String(raw.title || titleFromMarkdown(raw.bodyMarkdown || raw.body_markdown || '', 'Source Summary')).trim();
  if (markdown && !/^#\s+/m.test(markdown)) {
    markdown = `# ${String(metadata.title || rawTitle || 'Source Summary').trim()}\n\n${markdown}`;
  }
  const title = String(metadata.title || titleFromMarkdown(markdown, rawTitle || 'Source Summary')).trim();
  const summary = String(metadata.summary || metadata.description || '').trim()
    || firstSentences(markdown, 1)
    || firstSentences(raw.bodyText || raw.bodyMarkdown || '', 1);
  const type = String(metadata.type || 'source_summary').trim() || 'source_summary';
  const category = String(metadata.category || type).trim() || type;
  const slug = slugify(title || rawTitle || rawPath, 'source-summary');
  const quote = String(raw.bodyText || raw.bodyMarkdown || '').slice(0, 240);
  const claimId = `claim-${slug}-llm`;
  return {
    summary: summary || `Materialize ${title}`,
    changes: [{
      path: `wiki/sources/${slug}.md`,
      changeType: 'create',
      type,
      category,
      title,
      summary,
      tags: uniqueTags([...(Array.isArray(raw.tags) ? raw.tags : []), ...splitTags(metadata.tags || metadata.tag || []), type]),
      bodyMarkdown: markdown,
      claims: [{
        claimId,
        text: summary || title,
        type: 'assertion',
        confidence: 0.7
      }],
      evidence: rawPath ? [{
        claimId,
        evidenceId: `ev-${slug}-llm`,
        sourcePath: rawPath,
        sourceRevision: Number(raw.sourceRevision || raw.source_revision || 1),
        sourceHash: String(raw.contentHash || raw.content_hash || ''),
        locator: 'body',
        quoteOffset: 0,
        quoteLength: quote.length,
        quote,
        usageType: 'evidence',
        confidence: 0.7
      }] : []
    }]
  };
}

function materializeLlmErrorPreview(payload) {
  const text = materializeTextCandidates(payload).join('\n').replace(/\s+/g, ' ').trim();
  if (text) return text.slice(0, 300);
  try {
    return JSON.stringify(payload).slice(0, 300);
  } catch {
    return '';
  }
}

function materializeCompletionExtraBody(runtime: any = {}) {
  const profile = resolveOpenAiModelProfile(runtime.model, runtime.modelMeta, runtime.modelOverrides);
  const id = String(`${runtime.model || ''} ${profile?.family || ''}`).toLowerCase();
  const meta = asObject(runtime.modelMeta);
  const owner = String(
    meta.ownedBy || meta.owned_by || meta.owner || meta.provider
    || meta.raw?.owned_by || meta.raw?.ownedBy || meta.raw?.owner || meta.raw?.provider || ''
  ).toLowerCase();
  const maxOutputTokensParam = profile?.maxOutputTokensParam === 'max_completion_tokens'
    ? 'max_completion_tokens'
    : 'max_tokens';
  const body: any = {
    [maxOutputTokensParam]: MATERIALIZE_MAX_OUTPUT_TOKENS,
    metadata: {
      source: 'wiki_materialize',
      rag: {
        enabled: false
      }
    }
  };
  if (id.includes('qwen')) {
    if (owner.includes('vllm')) {
      body.chat_template_kwargs = { enable_thinking: false };
    } else if (['ollama', 'openwebui', 'open-webui'].some((value) => owner.includes(value))) {
      body.think = false;
    } else {
      // The current LM Studio/OpenAI-compatible Qwen endpoint only honors this
      // standard snake_case control; think/chat-template flags are ignored.
      body.reasoning_effort = 'none';
    }
  } else if (id.includes('gpt-5') || /(^|[\s/:])o[134](?=$|[-_.:/\s])/.test(id)) {
    body.reasoning_effort = 'none';
  } else if (shouldUseThinkParam(runtime.model, runtime.modelMeta)) {
    body.think = false;
  }
  if (profile?.family === 'glm' || ['glm', 'zhipu', 'z.ai', 'zai'].some((value) => id.includes(value))) {
    body.thinking = { type: 'disabled', clear_thinking: true };
  }
  return body;
}

function materializeCompletionRuntime(runtime: any = {}) {
  const profile = resolveOpenAiModelProfile(runtime.model, runtime.modelMeta, runtime.modelOverrides);
  const model = String(runtime.model || '').trim();
  const id = model.toLowerCase();
  if (!model || profile?.maxOutputTokensParam !== 'omit' || !id.includes('gpt-5')) return runtime;
  const overrides = asObject(runtime.modelOverrides);
  return {
    ...runtime,
    modelOverrides: {
      ...overrides,
      [model]: {
        ...asObject(overrides[model]),
        maxOutputTokensParam: 'max_completion_tokens'
      }
    }
  };
}

async function requestMaterializeCompletion(runtime, messages, timeoutCode = 'materialize_llm_timeout', options: any = {}) {
  const requestRuntime = materializeCompletionRuntime(runtime);
  try {
    return await runPagedText({
      runtime: requestRuntime,
      messages,
      timeoutCode,
      temperature: 0.2,
      maxContinuations: Math.max(0, Math.min(4, Number(options.maxContinuations || 0))),
      unavailableCode: 'materialize_llm_model_unavailable',
      fetchImpl: requestRuntime.fetchImpl,
      signal: requestRuntime.signal,
      stream: false,
      onDelta: undefined,
      reasoningAsContent: false,
      includeDefaultExtraBody: false,
      extraBody: materializeCompletionExtraBody(requestRuntime)
    });
  } catch (err) {
    const message = String(err?.message || err || '');
    if (message.includes('model_unavailable')) throw new Error('materialize_llm_model_required');
    if (message.startsWith('llm_text_request_failed:')) {
      const parts = message.split(':');
      const status = err?.status || parts[1] || '';
      const detail = err?.detail || parts.slice(2).join(':');
      throw materializeLlmRequestError(status, detail, requestRuntime, err?.url || '');
    }
    throw err;
  }
}

function materializeLlmRequestError(status, detail, runtime: any = {}, url = '') {
  const detailText = String(detail || '').replace(/\s+/g, ' ').trim().slice(0, 256);
  const model = String(runtime.model || '').trim();
  let endpoint = '';
  try {
    endpoint = new URL(url).pathname;
  } catch {
    endpoint = String(url || '').trim();
  }
  const code = /model not found/i.test(detailText)
    ? 'materialize_llm_model_not_found'
    : 'materialize_llm_request_failed';
  return new Error([
    code,
    String(status || ''),
    model ? `model=${model}` : '',
    endpoint ? `endpoint=${endpoint}` : '',
    detailText
  ].filter(Boolean).join(':'));
}

function resolveMaterializeRuntime(config: any = {}, upstreamConfig: any = {}) {
  const applied = asObject(config);
  const rag = asObject(applied.rag);
  const upstream = asObject(applied.upstream);
  const provider = asObject(applied.provider);
  const upstreamMaxBytes = Number(upstreamConfig.upstreamMaxBytes || rag.upstreamMaxBytes || 0) || undefined;
  return {
    baseUrl: String(upstreamConfig.baseUrl || upstream.baseUrl || '').trim(),
    token: String(upstreamConfig.token || upstream.token || '').trim(),
    model: String(upstreamConfig.model || upstream.model || '').trim(),
    timeoutMs: Math.max(MATERIALIZE_MIN_TIMEOUT_MS, Number(upstreamConfig.timeoutMs || provider.upstreamTimeoutMs || 60000)),
    fetchImpl: upstreamConfig.fetchImpl,
    signal: upstreamConfig.signal,
    onDelta: typeof upstreamConfig.onDelta === 'function' ? upstreamConfig.onDelta : undefined,
    modelMeta: upstreamConfig.modelMeta || upstream.modelMeta || {},
    modelOverrides: upstreamConfig.modelOverrides || upstream.modelOverrides || {},
    upstreamMaxBytes,
    maxBodyBytes: upstreamMaxBytes
  };
}

function buildMaterializeMessages(context) {
  const raw = asObject(context.raw);
  const payload = {
    task: 'materialize_raw_source_wiki_document',
    schema: context.schema || null,
    source: {
      id: raw.id || '',
      path: raw.path || '',
      title: raw.title || '',
      summary: raw.summary || '',
      tags: Array.isArray(raw.tags) ? raw.tags : [],
      sourceRevision: Number(raw.sourceRevision || 1),
      contentHash: raw.contentHash || ''
    },
    primaryTarget: context.primaryTarget ? {
      id: context.primaryTarget.id,
      path: context.primaryTarget.path,
      title: context.primaryTarget.title,
      type: context.primaryTarget.type
    } : null,
    sourceBlocks: (Array.isArray(context.sourceBlocks) ? context.sourceBlocks : []).map((block) => ({
      blockId: block.blockId,
      index: block.index,
      kind: block.kind,
      markdown: block.markdown
    })),
    outputHint: 'Return exactly one RAG-oriented Markdown document with claims mapped to supplied source block IDs. Do not return application-owned paths, revisions, hashes, evidence, or source links.'
  };
  return [
    {
      role: 'system',
      content: formatPrompt('wiki/materialize-source.system.md')
    },
    {
      role: 'user',
      content: formatPrompt('wiki/materialize-source.user.md', {
        contextJson: JSON.stringify(payload)
      })
    }
  ];
}

function materializeChunkSourceBlock(block) {
  const sourceBlock: any = {
    blockId: block.blockId || block.unitId || '',
    index: Number(block.index || 0),
    kind: block.kind || 'paragraph',
    markdown: block.markdown || block.text || ''
  };
  const fragmentIndex = Number(block.fragmentIndex || 0);
  const fragmentCount = Number(block.fragmentCount || 0);
  if (fragmentCount > 1 && fragmentIndex > 0) {
    sourceBlock.fragment = {
      index: fragmentIndex,
      count: fragmentCount
    };
  }
  return sourceBlock;
}

function buildMaterializeChunkMessages(context, units, chunk) {
  const raw = asObject(context.raw);
  const payload = {
    task: 'materialize_raw_source_wiki_document_chunk',
    source: {
      id: raw.id || '',
      path: raw.path || '',
      title: raw.title || '',
      summary: raw.summary || '',
      tags: Array.isArray(raw.tags) ? raw.tags : [],
      sourceRevision: Number(raw.sourceRevision || 1),
      contentHash: raw.contentHash || ''
    },
    chunk: {
      index: Number(chunk?.index || 1),
      count: Number(chunk?.count || 1)
    },
    sourceBlocks: (Array.isArray(units) ? units : []).map(materializeChunkSourceBlock),
    outputHint: 'Return one JSON section fragment. Do not return application-owned paths, revisions, hashes, evidence, or source links.'
  };
  return [
    {
      role: 'system',
      content: formatPrompt('wiki/materialize-chunk.system.md')
    },
    {
      role: 'user',
      content: formatPrompt('wiki/materialize-chunk.user.md', {
        contextJson: JSON.stringify(payload)
      })
    }
  ];
}

function materializeRequestByteBudget(runtime: any = {}) {
  const maxBytes = Number(runtime.upstreamMaxBytes || runtime.maxBodyBytes || 0) || 0;
  if (!maxBytes) return 0;
  return Math.max(4096, Math.floor(maxBytes * 0.68));
}

function materializeMessagesBytes(runtime, messages) {
  const extraBody = materializeCompletionExtraBody(runtime);
  return Buffer.byteLength(JSON.stringify({
    model: runtime.model,
    messages,
    stream: false,
    temperature: 0.2,
    ...extraBody
  }), 'utf8');
}

function compactMaterializeContext(context, rawBody, options: any = {}) {
  const schemaBytes = Number(options.schemaBytes || 5000);
  const linkedItemBytes = Number(options.linkedItemBytes || 1800);
  const relatedItemBytes = Number(options.relatedItemBytes || 1000);
  const raw = {
    ...asObject(context.raw),
    bodyMarkdown: String(rawBody || ''),
    bodyText: truncateUtf8(normalizeBodyText(rawBody || ''), Math.min(1600, Math.max(400, Number(options.rawTextBytes || 1200))))
  };
  return {
    ...context,
    materializePhase: options.phase || 'full',
    chunk: options.chunk || null,
    sourceUnits: Array.isArray(options.sourceUnits) ? options.sourceUnits : (Array.isArray(context.sourceUnits) ? context.sourceUnits : []),
    schema: context.schema ? {
      ...context.schema,
      bodyMarkdown: truncateUtf8(context.schema.bodyMarkdown || '', schemaBytes),
      bodyText: truncateUtf8(context.schema.bodyText || '', 600)
    } : null,
    raw,
    linkedWiki: (Array.isArray(context.linkedWiki) ? context.linkedWiki : []).slice(0, 8).map((row) => ({
      ...row,
      bodyMarkdown: truncateUtf8(row.bodyMarkdown || '', linkedItemBytes),
      bodyText: truncateUtf8(row.bodyText || '', 300)
    })),
    relatedSources: (Array.isArray(context.relatedSources) ? context.relatedSources : []).slice(0, 6).map((row) => ({
      ...row,
      bodyMarkdown: truncateUtf8(row.bodyMarkdown || '', relatedItemBytes),
      bodyText: truncateUtf8(row.bodyText || '', 240)
    }))
  };
}

function splitUtf8MaterializeChunks(text, maxBytes, overlapChars = 240) {
  const source = String(text || '');
  if (!source) return [''];
  const limit = Math.max(1024, Number(maxBytes || 0));
  const out = [];
  let start = 0;
  while (start < source.length) {
    let low = start + 1;
    let high = source.length;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (Buffer.byteLength(source.slice(start, mid), 'utf8') <= limit) low = mid;
      else high = mid - 1;
    }
    let end = Math.max(start + 1, low);
    if (end < source.length) {
      const boundary = Math.max(source.lastIndexOf('\n\n', end), source.lastIndexOf('\n', end));
      if (boundary > start + Math.floor((end - start) * 0.55)) end = boundary;
    }
    out.push(source.slice(start, end));
    if (end >= source.length) break;
    const next = Math.max(start + 1, end - Math.max(0, overlapChars));
    start = next;
  }
  return out;
}

function splitMaterializeUnitForBudget(unit, maxBytes, fitsBlocks = null) {
  const limit = Math.max(1024, Number(maxBytes || 0));
  const source = String(unit?.markdown || unit?.text || '');
  const fits = (block) => fitsBlocks
    ? fitsBlocks([block])
    : Buffer.byteLength(JSON.stringify(materializeChunkSourceBlock(block)), 'utf8') <= limit;
  if (fits(unit)) {
    return [unit];
  }

  const provisionalFragmentCount = Math.max(2, source.length);
  const fragments = [];
  let start = 0;
  while (start < source.length) {
    let low = start + 1;
    let high = source.length;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      const fragment = {
        ...unit,
        markdown: source.slice(start, mid),
        text: source.slice(start, mid),
        fragmentIndex: provisionalFragmentCount,
        fragmentCount: provisionalFragmentCount
      };
      if (fits(fragment)) {
        low = mid;
      } else {
        high = mid - 1;
      }
    }

    let end = Math.max(start + 1, low);
    if (
      end < source.length
      && source.charCodeAt(end - 1) >= 0xD800
      && source.charCodeAt(end - 1) <= 0xDBFF
      && source.charCodeAt(end) >= 0xDC00
      && source.charCodeAt(end) <= 0xDFFF
    ) {
      end -= 1;
    }
    if (end < source.length) {
      const paragraphBoundary = source.lastIndexOf('\n\n', end - 2);
      const lineBoundary = source.lastIndexOf('\n', end - 1);
      const boundary = Math.max(paragraphBoundary, lineBoundary);
      if (boundary > start + Math.floor((end - start) * 0.55)) {
        end = boundary + (boundary === paragraphBoundary ? 2 : 1);
      }
    }
    if (end <= start) {
      end = Math.min(source.length, start + 1);
    }
    fragments.push(source.slice(start, end));
    start = end;
  }

  return fragments.map((markdown, index) => ({
    ...unit,
    markdown,
    text: markdown,
    fragmentIndex: index + 1,
    fragmentCount: fragments.length
  }));
}

function splitMaterializeUnitChunks(units, maxBytes, fitsBlocks = null) {
  const limit = Math.max(1024, Number(maxBytes || 0));
  const out = [];
  let current = [];
  let currentBytes = 2;
  for (const unit of Array.isArray(units) ? units : []) {
    const fragments = splitMaterializeUnitForBudget(unit, limit, fitsBlocks);
    for (const fragment of fragments) {
      const unitBytes = Buffer.byteLength(JSON.stringify(materializeChunkSourceBlock(fragment)), 'utf8');
      const separatorBytes = current.length ? 1 : 0;
      const exceedsBudget = fitsBlocks
        ? !fitsBlocks([...current, fragment])
        : currentBytes + separatorBytes + unitBytes > limit;
      if (current.length && exceedsBudget) {
        out.push(current);
        current = [];
        currentBytes = 2;
      }
      current.push(fragment);
      currentBytes += (current.length > 1 ? 1 : 0) + unitBytes;
    }
  }
  if (current.length || !out.length) out.push(current);
  return out;
}

function mergeMaterializeChunkDocuments(raw, context, chunkResponses) {
  const rows = Array.isArray(chunkResponses) ? chunkResponses : [];
  const title = String(rows.find((row) => row?.title)?.title || raw?.title || 'Source Summary').trim();
  const summaries = rows.map((row) => String(row?.summary || '').trim()).filter(Boolean);
  const summary = summaries.join(' ').slice(0, 1200) || title;
  const tags = uniqueTags(rows.flatMap((row) => Array.isArray(row?.tags) ? row.tags : []));
  const bodySections = rows.map((row) =>
    String(row?.bodyMarkdown || '').trim().replace(/^#(?:\s+|$)/, '## ')
  ).filter(Boolean);
  const omissionsByUnitId = new Map();
  for (const omission of rows.flatMap((row) => Array.isArray(row?.omissions) ? row.omissions : [])) {
    const unitId = String(omission?.unitId || omission?.unit_id || '').trim();
    if (unitId && !omissionsByUnitId.has(unitId)) omissionsByUnitId.set(unitId, omission);
  }
  return {
    title,
    summary,
    tags,
    bodyMarkdown: [`# ${title}`, '', `> ${summary}`, '', ...bodySections].join('\n'),
    claims: rows.flatMap((row, chunkIndex) =>
      (Array.isArray(row?.claims) ? row.claims : []).map((claim, claimIndex) => ({
        ...claim,
        claimId: `chunk-${chunkIndex + 1}-${claim?.claimId || claim?.claim_id || claimIndex + 1}`
      }))
    ),
    omissions: [...omissionsByUnitId.values()]
  };
}

async function callMaterializeLlm(context, config: any = {}, upstreamConfig = {}) {
  const runtime = resolveMaterializeRuntime(config, upstreamConfig);
  if (!runtime.baseUrl) throw new Error('materialize_llm_base_url_required');
  if (!runtime.model) throw new Error('materialize_llm_model_required');

  const messages = buildMaterializeMessages(context);
  const configuredBudget = materializeRequestByteBudget(runtime);
  const promptBudget = configuredBudget
    ? Math.min(configuredBudget, MATERIALIZE_PLAN_MAX_PROMPT_BYTES)
    : MATERIALIZE_PLAN_MAX_PROMPT_BYTES;
  if (materializeMessagesBytes(runtime, messages) > promptBudget) {
    const emptyChunkMessages = buildMaterializeChunkMessages(context, [], { index: 1, count: 1 });
    const emptyChunkBytes = materializeMessagesBytes(runtime, emptyChunkMessages);
    const chunkBytes = Math.max(1024, promptBudget - emptyChunkBytes - 1024);
    const fitsChunkPrompt = (sourceBlocks) => materializeMessagesBytes(
      runtime,
      buildMaterializeChunkMessages(context, sourceBlocks, { index: 999999, count: 999999 })
    ) <= promptBudget;
    const unitChunks = splitMaterializeUnitChunks(context.sourceBlocks, chunkBytes, fitsChunkPrompt);
    const chunkResponses = [];
    for (let index = 0; index < unitChunks.length; index += 1) {
      const chunkMessages = buildMaterializeChunkMessages(context, unitChunks[index], {
        index: index + 1,
        count: unitChunks.length
      });
      const chunkMessageBytes = materializeMessagesBytes(runtime, chunkMessages);
      if (chunkMessageBytes > promptBudget) {
        throw new Error(`materialize_prompt_budget_exceeded:chunk:${index + 1}`);
      }
      const out = await requestMaterializeCompletion(runtime, chunkMessages, 'materialize_llm_timeout', {
        maxContinuations: MATERIALIZE_MAX_CONTINUATIONS
      });
      const parsed = parseMaterializeJsonValue(String(out?.text || '').trim());
      if (!parsed?.bodyMarkdown) throw new Error(`invalid_materialize_chunk_response:${index + 1}`);
      chunkResponses.push(parsed);
    }
    return {
      response: mergeMaterializeChunkDocuments(context.raw, context, chunkResponses),
      model: runtime.model,
      contentMode: 'chunked-single-document-json',
      chunkCount: unitChunks.length,
      requestCount: unitChunks.length
    };
  }

  const out = await requestMaterializeCompletion(runtime, messages, 'materialize_llm_timeout', {
    maxContinuations: MATERIALIZE_MAX_CONTINUATIONS
  });
  const text = String(out?.text || '').trim();
  const parsed = parseMaterializeJsonValue(text);
  const bodyMarkdown = String(valueByAliases(asObject(parsed), ['bodyMarkdown', 'body_markdown', 'markdown']) || '').trim();
  return {
    response: parsed && typeof parsed === 'object' && bodyMarkdown ? parsed : {},
    model: runtime.model,
    contentMode: parsed && typeof parsed === 'object' && bodyMarkdown ? 'single-document-json' : 'deterministic-invalid-document',
    chunkCount: 0,
    requestCount: 1
  };
}

function buildMaterializeRepairMessages(context, materialized, coverage) {
  const missingUnits = (Array.isArray(coverage?.units) ? coverage.units : [])
    .filter((unit) => unit.status === 'missing')
    .map((unit) => ({
      unitId: unit.unitId,
      index: unit.index,
      kind: unit.kind,
      text: unit.text,
      exactLiterals: unit.exactLiterals,
      literalMissing: unit.literalMissing
    }));
  const payload = {
    task: 'repair_source_coverage_in_single_wiki_document',
    source: {
      id: context.raw?.id || '',
      path: context.raw?.path || '',
      title: context.raw?.title || '',
      sourceRevision: Number(context.raw?.sourceRevision || 1),
      contentHash: context.raw?.contentHash || ''
    },
    currentDocument: (() => {
      const currentChange = materialized?.changes?.[0] || {};
      return {
        title: currentChange.title || '',
        summary: currentChange.summary || '',
        tags: Array.isArray(currentChange.tags) ? currentChange.tags : [],
        bodyMarkdown: currentChange.bodyMarkdown || '',
        claims: Array.isArray(currentChange.claims) ? currentChange.claims : [],
        omissions: Array.isArray(materialized?.omissions) ? materialized.omissions : []
      };
    })(),
    missingSourceUnits: missingUnits
  };
  return [
    {
      role: 'system',
      content: [
        'You repair a source-faithful Wiki document.',
        'Return the complete single-document JSON contract, not a patch.',
        'Keep one bodyMarkdown.',
        'Add every missing source unit to claims and bodyMarkdown.',
        'Preserve every listed exact literal verbatim.',
        'Do not reintroduce an allowed omission.'
      ].join('\n')
    },
    {
      role: 'user',
      content: JSON.stringify(payload)
    }
  ];
}

async function repairMaterializeCoverageWithLlm(context, materialized, coverage, config: any = {}, upstreamConfig: any = {}) {
  const runtime = resolveMaterializeRuntime(config, { ...upstreamConfig, onDelta: undefined });
  if (!runtime.baseUrl || !runtime.model) return null;
  const messages = buildMaterializeRepairMessages(context, materialized, coverage);
  const promptBudget = materializeRequestByteBudget(runtime);
  if (promptBudget && materializeMessagesBytes(runtime, messages) > promptBudget) return null;
  const out = await requestMaterializeCompletion(runtime, messages, 'materialize_llm_timeout');
  const text = String(out?.text || '').trim();
  const response = parseMaterializeJsonValue(text);
  const bodyMarkdown = String(valueByAliases(asObject(response), ['bodyMarkdown', 'body_markdown', 'markdown']) || '').trim();
  return response && typeof response === 'object' && bodyMarkdown ? response : null;
}

function createWikiChangeSet(dataRoot, input: any = {}, config = {}) {
  return withDb(dataRoot, config, (db) => db.transaction(() => createWikiChangeSetInDb(db, input))());
}

function listWikiChangeSets(dataRoot, input: any = {}, config = {}) {
  return withDb(dataRoot, config, (db) => {
    const status = String(input.status || '').trim();
    const sourcePath = String(input.sourcePath || input.source_path || '').trim();
    const targetPath = String(input.targetPath || input.target_path || '').trim();
    const limit = Math.max(1, Math.min(500, Number(input.limit || 100) || 100));
    const where = [];
    const params: any = { limit };
    if (status) {
      where.push('cs.status = @status');
      params.status = status;
    }
    if (sourcePath) {
      where.push('cs.source_path = @source_path');
      params.source_path = sourcePath;
    }
    if (targetPath) {
      where.push('EXISTS (SELECT 1 FROM wiki_change_set_items item WHERE item.change_set_id = cs.id AND item.target_path = @target_path)');
      params.target_path = targetPath;
    }
    const rows = db.prepare(
      `SELECT cs.id FROM wiki_change_sets cs ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY cs.updated_at DESC LIMIT @limit`
    ).all(params);
    return rows.map((row) => hydrateWikiChangeSet(db, row.id));
  });
}

function getWikiChangeSet(dataRoot, input: any = {}, config = {}) {
  const id = String(typeof input === 'string' ? input : input.changeSetId || input.change_set_id || input.id || '').trim();
  if (!id) throw new Error('wiki_change_set_id_required');
  return withDb(dataRoot, config, (db) => hydrateWikiChangeSet(db, id));
}

function materializeApplyDocument(item, inputDocument, cfg) {
  const input = asObject(inputDocument);
  if (!Object.keys(input).length) return item;
  if (String(input.itemId || '') !== String(item.itemId || '')) {
    throw new Error('wiki_change_set_document_mismatch');
  }
  const bodyMarkdown = String(input.bodyMarkdown || '');
  if (!bodyMarkdown.trim()) throw new Error('wiki_change_set_body_required');
  if (bodyMarkdown.length > maxWikiPageChars(cfg, { materialize: true })) {
    throw new Error(`wiki_page_too_large:${item.targetPath}`);
  }
  return {
    ...item,
    title: String(input.title || item.title).trim(),
    summary: String(input.summary || ''),
    tags: uniqueTags(input.tags || []),
    bodyMarkdown
  };
}

function applyWikiChangeSet(dataRoot, input: any = {}, config = {}) {
  const cfg = normalizeConfig(config);
  const searchProjectionEnabled = shouldScheduleSearchProjectionForConfig(cfg);
  const id = String(input.changeSetId || input.change_set_id || input.id || '').trim();
  if (!id) throw new Error('wiki_change_set_id_required');
  const included = new Set((input.includedItemIds || input.included_item_ids || []).map((value) => String(value || '').trim()).filter(Boolean));
  const out = withDb(dataRoot, cfg, (db) => {
    const tx = db.transaction(() => {
      const changeSet = hydrateWikiChangeSet(db, id);
      if (!changeSet) throw new Error(`wiki_change_set_not_found:${id}`);
      if (Number(changeSet.format_version || 1) !== 1) throw new Error('knowledge_split_review_required');
      if (changeSet.status === 'applied') {
        return { ok: true, changeSetId: id, status: 'applied', appliedDocs: [], conflicts: [], alreadyApplied: true };
      }
      if (changeSet.status !== 'draft') throw new Error(`wiki_change_set_not_draft:${id}:${changeSet.status}`);
      const items = changeSet.items.filter((item) => !included.size || included.has(item.itemId));
      if (!items.length) throw new Error('wiki_change_set_items_required');
      const hasDocumentOverride = Object.keys(asObject(input.document)).length > 0;
      if (hasDocumentOverride && (
        Number(changeSet.coverage?.version || 0) !== MATERIALIZE_COVERAGE_VERSION
        || changeSet.items.length !== 1
        || items.length !== 1
      )) {
        throw new Error('wiki_change_set_single_document_required');
      }
      const conflicts = [
        ...validateChangeSetSourcePrecondition(db, changeSet),
        ...validateChangeSetTargetPreconditions(db, items),
        ...validateChangeSetEvidence(db, items)
      ];
      if (conflicts.length) throw wikiChangeSetConflict(conflicts);
      const appliedItems = items.map((item) => materializeApplyDocument(item, input.document, cfg));
      const finalCoverage = revalidateMaterializeCoverageForApply(changeSet, appliedItems[0]);
      db.prepare('UPDATE wiki_change_sets SET coverage_json = ?, updated_at = ? WHERE id = ?')
        .run(JSON.stringify(finalCoverage), isoNow(), id);
      const appliedDocs = [];
      const appliedIds = new Set(items.map((item) => item.itemId));
      for (const item of appliedItems) {
        const existing = getDocById(db, item.targetDocId || item.targetPath);
        if (item.changeType === 'delete') {
          appliedDocs.push(deleteDocRow(db, existing.id, true, { searchProjectionEnabled }));
        } else {
          const docInput = {
            layer: 'wiki',
            type: item.type,
            category: item.category,
            sortOrder: item.sortOrder,
            path: item.targetPath,
            title: item.title,
            summary: item.summary,
            tags: item.tags,
            body_markdown: item.bodyMarkdown,
            claims: item.claims,
            evidence: item.evidence,
            sourceLinks: item.sourceLinks,
            status: 'active',
            freshness_status: 'current',
            management_mode: item.managementMode || 'hybrid',
            origin: 'llm'
          };
          appliedDocs.push(existing
            ? updateDocRow(db, existing.id, docInput, {
                searchProjectionEnabled,
                changeSummary: `apply change set ${id}`,
                revisionOrigin: 'llm'
              })
            : insertDocRow(db, docInput, {
                searchProjectionEnabled,
                changeSummary: `apply change set ${id}`,
                revisionOrigin: 'llm'
              }));
        }
      }
      const now = isoNow();
      const updateItem = db.prepare("UPDATE wiki_change_set_items SET status = ?, updated_at = ? WHERE id = ?");
      for (const item of changeSet.items) updateItem.run(appliedIds.has(item.itemId) ? 'applied' : 'skipped', now, item.itemId);
      db.prepare(
        "UPDATE wiki_change_sets SET status = 'applied', review_note = ?, applied_at = ?, updated_at = ? WHERE id = ?"
      ).run(String(input.reviewNote || input.review_note || ''), now, now, id);
      appendEvent(db, 'change_set_apply', '', `Applied change set ${id}`, {
        change_set_id: id,
        applied_items: items.length,
        skipped_items: changeSet.items.length - items.length,
        review_note: String(input.reviewNote || input.review_note || '')
      });
      rebuildWikiIndex(db);
      appendLog(db, 'apply', changeSet.title || id, [
        `Applied ${items.length} reviewed changes from change set ${id}.`,
        ...appliedDocs.slice(0, 20).map((doc) => doc.path ? `Updated ${doc.path}.` : `Updated document ${doc.id || ''}.`)
      ]);
      return { ok: true, changeSetId: id, status: 'applied', appliedDocs, conflicts: [] };
    });
    try {
      return tx();
    } catch (err) {
      if (err?.code === 'wiki_change_set_conflict') persistWikiChangeSetConflict(db, id, err.conflicts || []);
      throw err;
    }
  });
  if (searchProjectionEnabled) scheduleSearchProjectionDrain(dataRoot, { limit: Math.max(100, out.appliedDocs.length + 1), delayMs: 25 }, cfg);
  return out;
}

function rejectWikiChangeSet(dataRoot, input: any = {}, config = {}) {
  const id = String(input.changeSetId || input.change_set_id || input.id || '').trim();
  if (!id) throw new Error('wiki_change_set_id_required');
  return withDb(dataRoot, config, (db) => db.transaction(() => {
    const existing = db.prepare('SELECT * FROM wiki_change_sets WHERE id = ?').get(id);
    if (!existing) throw new Error(`wiki_change_set_not_found:${id}`);
    if (existing.status === 'applied') throw new Error(`wiki_change_set_already_applied:${id}`);
    const now = isoNow();
    const reason = String(input.reason || input.rejectionReason || input.rejection_reason || input.reviewNote || input.review_note || '').trim();
    db.prepare(
      "UPDATE wiki_change_sets SET status = 'rejected', rejection_reason = ?, review_note = ?, rejected_at = ?, updated_at = ? WHERE id = ?"
    ).run(reason, String(input.reviewNote || input.review_note || ''), now, now, id);
    db.prepare("UPDATE wiki_change_set_items SET status = 'rejected', updated_at = ? WHERE change_set_id = ?").run(now, id);
    appendEvent(db, 'change_set_reject', '', `Rejected change set ${id}`, { change_set_id: id, reason });
    return hydrateWikiChangeSet(db, id);
  })());
}

function materializedDocumentPayload(db, raw, materialized, provider, meta: any = {}) {
  const changes = Array.isArray(materialized?.changes) ? materialized.changes : [];
  if (!changes.length) throw new Error('invalid_materialize_response:document_required');
  const documents = changes.map((change) => {
    const existing = getDocByPath(db, change.path);
    const sourceLinksByPath = new Map();
    if (existing) {
      const rows = db.prepare(
        'SELECT raw_path, raw_revision, raw_hash, link_type FROM wiki_source_links WHERE wiki_doc_id = ? ORDER BY raw_path'
      ).all(existing.id);
      for (const row of rows) {
        sourceLinksByPath.set(row.raw_path, {
          sourcePath: row.raw_path,
          sourceRevision: Number(row.raw_revision || 1),
          sourceHash: row.raw_hash,
          linkType: row.link_type
        });
      }
    }
    if (raw.path) {
      sourceLinksByPath.set(raw.path, {
        sourcePath: raw.path,
        sourceRevision: Number(raw.source_revision || 1),
        sourceHash: raw.content_hash,
        linkType: 'source'
      });
    }
    return {
      targetPath: change.path,
      path: change.path,
      changeType: change.changeType === 'delete' ? 'delete' : existing ? 'update' : 'create',
      title: change.title,
      type: change.type || '',
      category: change.category || change.type || '',
      sortOrder: Number(change.sortOrder || existing?.sort_order || 0),
      summary: change.summary,
      tags: uniqueTags(change.tags || []),
      bodyMarkdown: change.bodyMarkdown,
      claims: Array.isArray(change.claims) ? change.claims : [],
      evidence: Array.isArray(change.evidence) ? change.evidence : [],
      sourceLinks: [...sourceLinksByPath.values()],
      sourcePath: raw.path,
      sourceRevision: Number(raw.source_revision || 1),
      sourceHash: raw.content_hash,
      targetDocId: existing?.id || '',
      baseContentHash: existing?.content_hash || '',
      managementMode: change.managementMode || existing?.management_mode || 'hybrid'
    };
  });
  const changeSet = createWikiChangeSetInDb(db, {
    title: String(meta.title || `Materialize ${raw.title}`),
    summary: materialized.summary,
    sourceRawDocId: raw.id,
    sourcePath: raw.path,
    sourceRevision: Number(raw.source_revision || 1),
    sourceHash: raw.content_hash,
    provider,
    model: String(meta.model || ''),
    instruction: String(meta.instruction || ''),
    coverage: asObject(materialized.coverage),
    documents
  });
  return {
    provider,
    model: String(meta.model || ''),
    contentMode: String(meta.contentMode || 'json'),
    chunkCount: Number(meta.chunkCount || 0),
    coverage: asObject(materialized.coverage),
    repair: asObject(materialized.repair),
    context: contextMeta(materialized.context),
    summary: materialized.summary,
    changeSet,
    documents: changeSet.documents,
    document: changeSet.document
  };
}

function assertMaterializeSourceUnchanged(raw, context) {
  const expected = asObject(context?.raw);
  const mismatch = !raw || raw.layer !== 'raw'
    || (expected.id && raw.id !== expected.id)
    || (expected.path && raw.path !== expected.path)
    || Number(raw.source_revision || 0) !== Number(expected.sourceRevision || 0)
    || String(raw.content_hash || '') !== String(expected.contentHash || '');
  if (!mismatch) return;
  const err: any = new Error(`wiki_materialize_source_conflict:${expected.path || raw?.path || ''}`);
  err.code = 'wiki_materialize_source_conflict';
  err.expected = {
    id: expected.id || '',
    path: expected.path || '',
    sourceRevision: Number(expected.sourceRevision || 0),
    sourceHash: String(expected.contentHash || '')
  };
  err.actual = {
    id: raw?.id || '',
    path: raw?.path || '',
    sourceRevision: Number(raw?.source_revision || 0),
    sourceHash: String(raw?.content_hash || '')
  };
  throw err;
}

// Legacy persistence/materialization: retained for existing data and compatibility tests; no Source management IPC.
async function materializeRawSourceWithLlm(dataRoot, input: any = {}, config: any = {}, upstreamConfig: any = {}) {
  const cfg = normalizeConfig(config);
  const picked = pickStructuredResponse(input, 'materialize_response', [
    'fixtureResponse',
    'fixture_response',
    'providerResponse',
    'provider_response',
    'llmResponse',
    'llm_response',
    'structuredResponse',
    'structured_response',
    'response'
  ]);

  const context = withDb(dataRoot, cfg, (db) => {
    const raw = getDocById(db, input.rawDocId || input.raw_doc_id || input.id || input.path);
    if (!raw || raw.layer !== 'raw') throw new Error('raw_source_required');
    return buildMaterializeContext(db, raw, cfg, input);
  });

  const llm: any = picked.response
    ? { response: picked.response, model: '', contentMode: 'structured', chunkCount: 0, provider: picked.provider }
    : await callMaterializeLlm(context, config, upstreamConfig);
  const provider = picked.response ? picked.provider : 'llm';

  const rawRecord = asObject(context.rawRecord);
  const legacyFixtureChanges = Boolean(picked.response && Array.isArray(asObject(picked.response).changes));
  let normalizedResponse: any = legacyFixtureChanges
    ? llm.response
    : materializeResponseFromDocument(llm.response, rawRecord, context);
  let materialized: any = normalizeMaterializeResponse(normalizedResponse, rawRecord, context, cfg);
  if (legacyFixtureChanges) {
    materialized = {
      ...materialized,
      changes: materialized.changes.slice(0, 1)
    };
  }
  let coverage = materializeCoverageReport(materialized, context);
  let repairMeta = { llmAttempts: 0, failed: false, error: '' };
  if (coverage.missingCount > 0) {
    try {
      const repairedResponse = await repairMaterializeCoverageWithLlm(context, materialized, coverage, config, upstreamConfig);
      if (repairedResponse) {
        repairMeta.llmAttempts = 1;
        materialized = normalizeMaterializeResponse(
          materializeResponseFromDocument(repairedResponse, rawRecord, context),
          rawRecord,
          context,
          cfg
        );
        coverage = materializeCoverageReport(materialized, context);
      }
    } catch (err) {
      repairMeta = { llmAttempts: 1, failed: true, error: String(err?.message || err || '').slice(0, 500) };
    }
  }
  materialized = {
    ...materialized,
    coverage,
    repair: {
      ...asObject(materialized.repair),
      ...repairMeta,
      planFallback: false,
      planFallbackReason: ''
    }
  };

  return withDb(dataRoot, cfg, (db) => {
    return db.transaction(() => {
      const raw = getDocById(db, input.rawDocId || input.raw_doc_id || input.id || input.path);
      if (!raw || raw.layer !== 'raw') throw new Error('raw_source_required');
      assertMaterializeSourceUnchanged(raw, context);
      return materializedDocumentPayload(db, raw, materialized, provider, {
        model: llm.model,
        contentMode: llm.contentMode || (picked.response ? 'structured' : 'json'),
        chunkCount: llm.chunkCount
      });
    })();
  });
}

function buildWikiEditContext(db, doc, cfg, instruction) {
  const schema = getDocByPath(db, 'schema.md');
  const sourceRows = db.prepare(
    `SELECT raw.* FROM wiki_source_links sl
     JOIN wiki_docs raw ON raw.path = sl.raw_path AND raw.layer = 'raw'
     WHERE sl.wiki_doc_id = ? ORDER BY sl.link_type = 'source' DESC, sl.updated_at DESC, raw.path ASC`
  ).all(doc.id);
  const claims = db.prepare('SELECT * FROM wiki_claims WHERE doc_id = ? ORDER BY claim_id LIMIT 100').all(doc.id)
    .map((row) => ({ ...row, claim_text: truncateUtf8(row.claim_text, 600) }));
  const evidence = db.prepare('SELECT * FROM wiki_evidence WHERE doc_id = ? ORDER BY claim_id, evidence_id LIMIT 150').all(doc.id)
    .map((row) => ({ ...row, evidence_quote: truncateUtf8(row.evidence_quote, 400) }));
  const currentWiki = {
    ...budgetContextDoc(doc, 48000),
    managementMode: doc.management_mode || 'hybrid',
    freshnessStatus: sourceLinkFreshness(doc, db.prepare(
      `SELECT sl.*, CASE WHEN raw.id IS NULL THEN 0 ELSE 1 END AS raw_exists,
              raw.source_revision AS current_raw_revision, raw.content_hash AS current_raw_hash
       FROM wiki_source_links sl LEFT JOIN wiki_docs raw ON raw.path = sl.raw_path AND raw.layer = 'raw'
       WHERE sl.wiki_doc_id = ?`
    ).all(doc.id)),
    claims,
    evidence
  };
  const currentSnapshot = changeSetSnapshot(db, doc);
  return {
    operation: 'wiki_edit',
    trace: ['schema', 'existing_wiki', sourceRows.length ? 'linked_sources' : ''].filter(Boolean),
    schema: budgetContextDoc(schema, 8000),
    instruction: String(instruction || '').trim(),
    currentWiki,
    raw: sourceRows[0] ? budgetContextDoc(sourceRows[0], 16000) : null,
    linkedSources: budgetContextRows(sourceRows, 24000, 8000),
    linkedSourceRecords: sourceRows,
    primaryTarget: {
      id: doc.id,
      path: doc.path,
      type: doc.type,
      title: doc.title,
      contentHash: doc.content_hash,
      revision: Number(doc.revision || 1),
      editableHash: editableSnapshotHash(currentSnapshot),
      managementMode: doc.management_mode || 'hybrid'
    },
    related: budgetContextRows(sourceRows, 24000, 8000),
    relatedPaths: sourceRows.map((row) => row.path)
  };
}

function buildWikiEditMessages(context) {
  return [
    { role: 'system', content: formatPrompt('wiki/edit-page.system.md') },
    {
      role: 'user',
      content: formatPrompt('wiki/edit-page.user.md', {
        instruction: context.instruction,
        contextJson: JSON.stringify({
          task: 'edit_existing_wiki_with_reviewable_change_set',
          instruction: context.instruction,
          schema: context.schema,
          currentWiki: context.currentWiki,
          primaryTarget: context.primaryTarget,
          linkedSources: context.linkedSources
        })
      })
    }
  ];
}

async function callWikiEditLlm(context, config: any = {}, upstreamConfig: any = {}) {
  const runtime = resolveMaterializeRuntime(config, upstreamConfig);
  if (!runtime.baseUrl) throw new Error('materialize_llm_base_url_required');
  if (!runtime.model) throw new Error('materialize_llm_model_required');
  const out = await requestMaterializeCompletion(runtime, buildWikiEditMessages(context), 'wiki_edit_llm_timeout');
  const text = String(out?.text || '').trim();
  if (!text) throw new Error('invalid_wiki_edit_llm_response');
  const parsed = parseMaterializeJsonValue(text);
  if (parsed && materializeResponseChanges(parsed).length) {
    return { response: parsed, model: runtime.model, contentMode: 'json-text', provider: 'llm' };
  }
  const pseudoContext = {
    raw: context.raw || {
      path: '',
      title: context.currentWiki.title,
      bodyMarkdown: context.currentWiki.bodyMarkdown,
      bodyText: context.currentWiki.bodyText,
      sourceRevision: 1,
      contentHash: context.currentWiki.contentHash
    }
  };
  return {
    response: materializeResponseFromMarkdown(text, pseudoContext),
    model: runtime.model,
    contentMode: out?.continuationCount ? 'markdown-continuation' : 'markdown',
    provider: 'llm'
  };
}

async function draftWikiEditWithLlm(dataRoot, input: any = {}, config: any = {}, upstreamConfig: any = {}) {
  const cfg = normalizeConfig(config);
  const idOrPath = String(input.path || input.id || input.docId || input.doc_id || '').trim();
  const instruction = String(input.instruction || input.prompt || '').trim();
  if (!idOrPath) throw new Error('wiki_edit_doc_required');
  if (!instruction) throw new Error('wiki_edit_instruction_required');
  const context = withDb(dataRoot, cfg, (db) => {
    const doc = getDocById(db, idOrPath);
    if (!doc || doc.layer !== 'wiki') throw new Error(`wiki_edit_doc_not_found:${idOrPath}`);
    return buildWikiEditContext(db, doc, cfg, instruction);
  });
  const picked = pickStructuredResponse(input, 'wiki_edit_response', [
    'fixtureResponse', 'fixture_response', 'providerResponse', 'provider_response',
    'llmResponse', 'llm_response', 'structuredResponse', 'structured_response', 'response'
  ]);
  const llm: any = picked.response
    ? { response: picked.response, model: '', contentMode: 'structured', provider: picked.provider }
    : await callWikiEditLlm(context, config, upstreamConfig);
  return withDb(dataRoot, cfg, (db) => db.transaction(() => {
    const doc = getDocById(db, idOrPath);
    if (!doc || doc.layer !== 'wiki') throw new Error(`wiki_edit_doc_not_found:${idOrPath}`);
    const currentSnapshot = changeSetSnapshot(db, doc);
    if (doc.content_hash !== context.primaryTarget.contentHash
      || Number(doc.revision || 0) !== Number(context.primaryTarget.revision || 0)
      || editableSnapshotHash(currentSnapshot) !== context.primaryTarget.editableHash) {
      throw new Error(`wiki_edit_conflict:${doc.path}`);
    }
    if (context.linkedSourceRecords[0]) {
      const currentRaw = getDocById(db, context.raw?.id || context.raw?.path);
      assertMaterializeSourceUnchanged(currentRaw, context);
    }
    const raw = context.linkedSourceRecords[0] || {
      id: '',
      path: '',
      title: doc.title,
      body_markdown: doc.body_markdown,
      body_text: doc.body_text,
      source_revision: 1,
      content_hash: doc.content_hash,
      tags_json: doc.tags_json
    };
    const normalized = normalizeMaterializeResponse(llm.response, raw, context, cfg);
    return materializedDocumentPayload(db, raw, normalized, llm.provider || picked.provider || 'llm', {
      model: llm.model,
      contentMode: llm.contentMode,
      title: `Edit ${doc.title}`,
      instruction
    });
  })());
}

const SEARCH_STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'this', 'that', 'what', 'which', 'about', 'into', 'does',
  '하는', '있는', '그리고', '에서', '으로', '대한', '무엇', '어떤', '관련', '정리'
]);

function pushUniqueKeyword(out, value, options: any = {}) {
  const clean = String(value || '')
    .trim()
    .replace(/^[\s"'`“”‘’()[\]{}<>]+|[\s"'`“”‘’()[\]{}<>.,;!?]+$/g, '');
  if (!clean) return;
  if (clean.length < Number(options.minLength || 2)) return;
  const key = clean.toLowerCase();
  if (SEARCH_STOP_WORDS.has(key)) return;
  if (out.some((term) => term.toLowerCase() === key)) return;
  out.push(clean);
}

function extractWikiSearchKeywords(query, maxTerms = 16) {
  const text = String(query || '').trim();
  const terms = [];
  const quoted = /"([^"]{2,160})"|'([^']{2,160})'|`([^`]{2,160})`/g;
  for (const match of text.matchAll(quoted)) {
    pushUniqueKeyword(terms, match[1] || match[2] || match[3], { minLength: 2 });
  }
  const patterns = [
    /\b[a-zA-Z][a-zA-Z0-9-]*--[0-9a-fA-F-]{16,}\b/g,
    /\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/g,
    /\bT\d{4}(?:\.\d{3})?\b/g,
    /\bCVE-\d{4}-\d{4,}\b/gi
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) pushUniqueKeyword(terms, match[0], { minLength: 3 });
  }
  const rawTokens = text.match(/[^\s"'`“”‘’()[\]{}<>]+/g) || [];
  for (const token of rawTokens) {
    const hasSpecial = /[^A-Za-z0-9가-힣]/.test(token);
    pushUniqueKeyword(terms, token, { minLength: hasSpecial ? 3 : 4 });
    if (hasSpecial) {
      token.split(/[^A-Za-z0-9가-힣]+/).forEach((part) =>
        pushUniqueKeyword(terms, part, { minLength: 3 })
      );
    }
  }
  const words = text.match(/[A-Za-z0-9가-힣]{2,}/g) || [];
  for (const word of words) {
    const hasKorean = /[가-힣]/.test(word);
    pushUniqueKeyword(terms, word, { minLength: hasKorean ? 2 : 4 });
  }
  return terms.slice(0, Math.max(1, Math.min(40, Number(maxTerms || 16))));
}

function ftsPhrase(term) {
  return `"${String(term || '').replace(/"/g, '""')}"`;
}

async function searchWikiDocs(dataRoot, input: any = {}, config = {}) {
  return searchWikiSqliteHybrid(dataRoot, input, normalizeConfig(config));
}

function includeNeedsRefreshInRag(input: any = {}, cfg: any = {}) {
  if (Object.prototype.hasOwnProperty.call(input, 'includeNeedsRefreshInRag')) return input.includeNeedsRefreshInRag === true;
  if (Object.prototype.hasOwnProperty.call(input, 'include_needs_refresh_in_rag')) return input.include_needs_refresh_in_rag === true;
  return cfg.includeNeedsRefreshInRag === true;
}

function citationFromRow(row) {
  return {
    path: row.path,
    title: row.title,
    type: row.type || row.doc_type || '',
    layer: row.layer
  };
}

function normalizeQueryCitations(input, defaultCitations = []) {
  const defaultsByPath = new Map(defaultCitations.map((row) => [row.path, row]));
  const citations = (Array.isArray(input) ? input : []).map((row) => {
    if (typeof row === 'string') {
      const pathValue = row.trim();
      return defaultsByPath.get(pathValue) || { path: pathValue, title: pathValue, type: '', layer: '' };
    }
    const obj = asObject(row);
    const pathValue = String(obj.path || obj.sourcePath || obj.source_path || '').trim();
    if (!pathValue) return null;
    const fallback = defaultsByPath.get(pathValue) || {};
    return {
      path: pathValue,
      title: String(obj.title || fallback.title || pathValue),
      type: String(obj.type || fallback.type || ''),
      layer: String(obj.layer || fallback.layer || '')
    };
  }).filter(Boolean);
  return citations.length ? citations : defaultCitations;
}

function fallbackQueryResponse(question, contextRows) {
  const citations = contextRows.map(citationFromRow);
  const primary = contextRows[0];
  const synthesis = primary
    ? `The wiki's current answer starts with [[${primary.path}|${primary.title}]]: ${firstSentences(primary.summary || primary.body_text || primary.body_markdown, 2) || 'No summary available.'}`
    : 'Unsupported / Needs source: no relevant wiki page was found.';
  return {
    answerMarkdown: [
      '# Answer',
      '',
      `Question: ${question}`,
      '',
      synthesis,
      '',
      '## Citations',
      '',
      ...(citations.length ? citations.map((c) => `- [[${c.path}|${c.title}]]`) : ['- Unsupported / Needs source'])
    ].join('\n'),
    citations
  };
}

function normalizeQueryResponse(responseValue, question, contextRows, provider) {
  const defaultCitations = contextRows.map(citationFromRow);
  const response = asObject(responseValue || fallbackQueryResponse(question, contextRows));
  const answer = String(response.answerMarkdown || response.answer_markdown || response.answer || response.markdown || '').trim();
  if (!answer) throw new Error('invalid_query_response:answer_required');
  const citationInput = response.citations || response.sources || [];
  const citations = normalizeQueryCitations(citationInput, defaultCitations);
  return {
    answer,
    citations,
    summary: String(response.summary || question).trim(),
    claims: normalizeWikiClaims(response.claims, answer),
    evidence: normalizeWikiEvidence(response.evidence, null, answer)
  };
}

async function queryWiki(dataRoot, input: any = {}, config = {}) {
  const cfg = normalizeConfig(config);
  const question = String(input.question || input.query || '').trim();
  if (!question) throw new Error('question_required');
  const hits = await searchWikiDocs(dataRoot, {
    query: question,
    limit: Number(input.limit || cfg.queryMaxPages || 8),
    includeNeedsRefreshInRag: includeNeedsRefreshInRag(input, cfg)
  }, cfg);
  return withDb(dataRoot, cfg, (db) => {
    const contextRows = (Array.isArray(hits) ? hits : []).map((row) => ({
      ...row,
      body_text: String(row.retrieval_text || row.summary || ''),
      body_markdown: String(row.retrieval_text || row.summary || '')
    })).slice(0, Number(cfg.queryMaxPages || 8));
    const rawFallbackUsed = contextRows.some((row) => row.layer === 'raw');
    const picked = pickStructuredResponse(input, 'query_response', [
      'fixtureResponse',
      'fixture_response',
      'providerResponse',
      'provider_response',
      'llmResponse',
      'llm_response',
      'structuredResponse',
      'structured_response',
      'response'
    ]);
    const queryResponse = normalizeQueryResponse(picked.response, question, contextRows, picked.provider);
    const citationAudit = auditCitations(queryResponse.answer, { citations: queryResponse.citations });
    const contextTrace = [
      'search:sqlite-hybrid-rrf',
      'context:wiki-first',
      rawFallbackUsed ? 'context:raw-fallback' : 'context:wiki-only',
      ...contextRows.map((row) => row.path),
      'answer:structured-provider'
    ];
    const queryPage = {
      path: `wiki/queries/${slugify(question, 'query')}.md`,
      title: question.slice(0, 120),
      summary: queryResponse.summary,
      bodyMarkdown: queryResponse.answer,
      claims: queryResponse.claims,
      evidence: queryResponse.evidence
    };
    appendEvent(db, 'query', '', `Query: ${question}`, {
      provider: picked.provider,
      contextTrace,
      citations: queryResponse.citations.map((c) => c.path),
      citationAudit
    });
    return {
      answer: queryResponse.answer,
      citations: queryResponse.citations,
      citationAudit,
      contextTrace,
      provider: picked.provider,
      rawFallbackUsed,
      queryPage
    };
  });
}

async function relatedWikiDocs(dataRoot, input: any = {}, config = {}) {
  const cfg = normalizeConfig(config);
  const idOrPath = String(input.id || input.path || '').trim();
  const source = idOrPath ? await readWikiSearchDocument(dataRoot, idOrPath, { config: cfg }) : null;
  if (idOrPath && !source) throw new Error(`wiki_doc_not_found:${idOrPath}`);
  const queryText = source
    ? [source.title, source.summary, source.retrieval_text].filter(Boolean).join('\n\n')
    : String(input.query || '').trim();
  if (!queryText) return [];
  const limit = Math.max(1, Math.min(100, Number(input.limit || cfg.bm25Limit || 20)));
  const rows = await searchWikiSqliteHybrid(dataRoot, {
    ...input,
    query: queryText,
    limit: Math.min(100, limit + (source ? 1 : 0))
  }, cfg);
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => !source || (row.id !== source.id && row.path !== source.path))
    .slice(0, limit);
}

function exportMarkdown(dataRoot, input: any = {}, config = {}) {
  const targetDir = String(input.targetDir || input.target_dir || '').trim();
  if (!targetDir) throw new Error('target_dir_required');
  return withDb(dataRoot, config, (db) => {
    const docs = db.prepare("SELECT * FROM wiki_docs WHERE status = 'active' ORDER BY path").all();
    let fileCount = 0;
    for (const doc of docs) {
      const safePath = assertSafeWikiPath(doc.path);
      const filePath = path.join(targetDir, safePath);
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, doc.body_markdown, 'utf8');
      fileCount += 1;
    }
    return { ok: true, targetDir, fileCount };
  });
}

function exportKbZip(dataRoot, input: any = {}, config = {}) {
  const zipPath = String(input.zipPath || input.zip_path || '').trim();
  if (!zipPath) throw new Error('zip_path_required');
  if (!input.legacyOnly && require('./knowledge/kbArchiveV3').hasRichContent(openWikiDb(dataRoot, config))) {
    return require('./knowledge/kbArchiveV3').exportArchive(dataRoot, input, config);
  }
  return withDb(dataRoot, config, (db) => exportLegacyKbZip(db, zipPath));
}

function importKbZip(dataRoot, input: any = {}, config = {}) {
  const zipPath = String(input.zipPath || input.zip_path || '').trim();
  if (!zipPath) throw new Error('zip_path_required');
  if (require('./knowledge/kbArchiveV3').isV3Archive(zipPath)) {
    return require('./knowledge/kbArchiveV3').importArchive(dataRoot, input, config);
  }
  return importLegacyKbZip(dataRoot, zipPath, input, config);
}

function importLegacyKbZip(dataRoot, zipPath, input, config) {
  const archive = readLegacyKbImport(zipPath, input);
  const cfg = normalizeConfig(config);
  const searchProjectionEnabled = shouldScheduleSearchProjectionForConfig(cfg);
  const out = withDb(dataRoot, cfg, (db) => restoreLegacyKbImport(db, archive, input.previewOnly, searchProjectionEnabled));
  scheduleSearchProjectionDrain(dataRoot, { limit: Math.max(100, archive.stats.wikiImported + archive.stats.wikiUpdated + 1), delayMs: 25 }, cfg);
  return out;
}

function wikiSearchState(db) {
  const row = db.prepare('SELECT * FROM wiki_search_state WHERE id = 1').get() || {};
  return {
    schemaVersion: Number(row.schema_version || WIKI_SEARCH_SCHEMA_VERSION),
    activeGeneration: Number(row.active_generation || 0),
    buildingGeneration: Number(row.building_generation || 0),
    requiresFullRebuild: Number(row.requires_full_rebuild || 0) === 1,
    reason: String(row.reason || ''),
    activeManifest: parseStoredJson(row.active_manifest_json, {}),
    lastVerifiedAt: String(row.last_verified_at || ''),
    updatedAt: String(row.updated_at || '')
  };
}

function reserveWikiSearchGeneration(db, reason = 'manual_rebuild') {
  const tx = db.transaction(() => {
    const state = wikiSearchState(db);
    const generation = Math.max(state.activeGeneration, state.buildingGeneration, 0) + 1;
    db.prepare(
      `UPDATE wiki_search_state
       SET schema_version = ?, building_generation = ?, requires_full_rebuild = 1,
           reason = ?, updated_at = ?
       WHERE id = 1`
    ).run(WIKI_SEARCH_SCHEMA_VERSION, generation, String(reason || 'manual_rebuild'), isoNow());
    return generation;
  });
  return tx();
}

function wikiSearchRebuildExecutionMode(input: any = {}) {
  return String(input.executionMode || input.execution_mode || '').trim().toLowerCase() === 'throughput'
    ? 'throughput'
    : 'balanced';
}

function wikiSearchRebuildFingerprint(config: any = {}, executionMode = 'balanced') {
  const cfg = normalizeConfig(config);
  return sha256(JSON.stringify({
    schemaVersion: WIKI_SEARCH_SCHEMA_VERSION,
    executionMode,
    embeddingProvider: cfg.embeddingProvider,
    embeddingModel: cfg.embeddingModel,
    embeddingDimensions: cfg.embeddingDimensions,
    embeddingDevice: cfg.embeddingDevice,
    embeddingDtype: cfg.embeddingDtype,
    embeddingBatchMode: cfg.embeddingBatchMode,
    embeddingChunkPolicyVersion: Number(cfg.embeddingChunkPolicyVersion || 2),
    searchLexicalFirst: cfg.searchLexicalFirst !== false,
    semanticSearchEnabled: cfg.semanticSearchEnabled !== false
  }));
}

function readWikiSearchRebuildCheckpoint(db) {
  const row = db.prepare('SELECT * FROM wiki_search_rebuild_checkpoint WHERE id = 1').get();
  if (!row) return null;
  return {
    generation: Number(row.generation || 0),
    fingerprint: String(row.fingerprint || ''),
    status: String(row.status || ''),
    executionMode: String(row.execution_mode || 'balanced'),
    lastDocPk: Number(row.last_doc_pk || 0),
    totalDocs: Number(row.total_docs || 0),
    processedDocs: Number(row.processed_docs || 0),
    stats: parseStoredJson(row.stats_json, {}),
    startedAt: String(row.started_at || ''),
    updatedAt: String(row.updated_at || '')
  };
}

function writeWikiSearchRebuildCheckpoint(db, checkpoint: any = {}) {
  const now = isoNow();
  db.prepare(
    `INSERT INTO wiki_search_rebuild_checkpoint(
       id, generation, fingerprint, status, execution_mode, last_doc_pk,
       total_docs, processed_docs, stats_json, started_at, updated_at
     ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       generation = excluded.generation,
       fingerprint = excluded.fingerprint,
       status = excluded.status,
       execution_mode = excluded.execution_mode,
       last_doc_pk = excluded.last_doc_pk,
       total_docs = excluded.total_docs,
       processed_docs = excluded.processed_docs,
       stats_json = excluded.stats_json,
       started_at = excluded.started_at,
       updated_at = excluded.updated_at`
  ).run(
    Number(checkpoint.generation || 0),
    String(checkpoint.fingerprint || ''),
    String(checkpoint.status || 'building'),
    String(checkpoint.executionMode || 'balanced'),
    Number(checkpoint.lastDocPk || 0),
    Number(checkpoint.totalDocs || 0),
    Number(checkpoint.processedDocs || 0),
    JSON.stringify(checkpoint.stats || {}),
    String(checkpoint.startedAt || now),
    now
  );
}

async function wikiSearchGenerationTablesExist(dataRoot, generation, config: any = {}) {
  const searchDb = await openWikiSearchDb(dataRoot, { create: false });
  if (!searchDb) return false;
  const tableNames = await searchDb.tableNames();
  const names = wikiSearchTableNames(generation, config);
  return [names.chunks, names.vectors, names.edges, names.heads]
    .every((tableName) => tableNames.includes(tableName));
}

async function rebuildWikiSearchIndexUnlocked(dataRoot, input: any = {}, config = {}) {
  const cfg = normalizeConfig(config);
  const db = openWikiDb(dataRoot, cfg);
  const executionMode = wikiSearchRebuildExecutionMode(input);
  const fingerprint = wikiSearchRebuildFingerprint(cfg, executionMode);
  const state = wikiSearchState(db);
  const savedCheckpoint = readWikiSearchRebuildCheckpoint(db);
  const canResume = input.forceFullRebuild !== true &&
    savedCheckpoint &&
    savedCheckpoint.generation > 0 &&
    savedCheckpoint.generation === state.buildingGeneration &&
    savedCheckpoint.fingerprint === fingerprint &&
    ['building', 'paused', 'failed'].includes(savedCheckpoint.status) &&
    await wikiSearchGenerationTablesExist(dataRoot, savedCheckpoint.generation, cfg);
  const generation = canResume
    ? savedCheckpoint.generation
    : reserveWikiSearchGeneration(db, input.reason || 'full_rebuild');
  const startedAt = canResume && savedCheckpoint.startedAt ? savedCheckpoint.startedAt : isoNow();
  const created = canResume
    ? { names: wikiSearchTableNames(generation, cfg) }
    : await createWikiSearchGeneration(dataRoot, generation, cfg, { deferIndexes: true });
  const tableOptions = {
    generation,
    chunksTable: created.names.chunks,
    vectorsTable: created.names.vectors,
    edgesTable: created.names.edges,
    headsTable: created.names.heads
  };
  const lexicalFirst = cfg.searchLexicalFirst !== false && isWikiEmbeddingEnabled(cfg);
  const rebuildChannelsMask = lexicalFirst ? WIKI_SEARCH_PRIMARY_MASK : WIKI_SEARCH_ALL_MASK;
  const total = Number(db.prepare("SELECT COUNT(*) AS n FROM wiki_docs WHERE status = 'active'").get().n || 0);
  const defaultBatchSize = executionMode === 'throughput' ? 128 : 24;
  const batchSize = Math.max(1, Math.min(128, Number(input.batchSize || input.batch_size || defaultBatchSize)));
  const embeddingBatchSize = Math.max(1, Math.min(128, Number(
    input.embeddingBatchSize || input.embedding_batch_size || cfg.embeddingBatchSize || (executionMode === 'throughput' ? 16 : 8)
  )));
  const writeBatchSize = Math.max(128, Math.min(10000, Number(
    input.writeBatchSize || input.write_batch_size || (executionMode === 'throughput' ? 5000 : 2000)
  )));
  const pipelineDepth = Math.max(1, Math.min(4, Number(
    input.pipelineDepth || input.pipeline_depth || cfg.searchProjectionPipelineDepth || 2
  )));
  let lastDocPk = canResume ? savedCheckpoint.lastDocPk : 0;
  let processed = canResume ? savedCheckpoint.processedDocs : 0;
  let chunks = canResume ? Number(savedCheckpoint.stats?.chunks || 0) : 0;
  let vectors = canResume ? Number(savedCheckpoint.stats?.vectors || 0) : 0;
  let embeddedVectors = canResume ? Number(savedCheckpoint.stats?.embeddedVectors || 0) : 0;
  let missingVectors = canResume ? Number(savedCheckpoint.stats?.missingVectors || 0) : 0;
  let edges = canResume ? Number(savedCheckpoint.stats?.edges || 0) : 0;
  const warnings = [];
  const vectorFailureDocIds = new Set();
  let resumeCleanupPending = canResume;
  const rebuildStartedMs = Date.parse(startedAt) || Date.now();
  const checkpointSnapshot = (status = 'building') => ({
    generation,
    fingerprint,
    status,
    executionMode,
    lastDocPk,
    totalDocs: total,
    processedDocs: processed,
    stats: { chunks, vectors, embeddedVectors, missingVectors, edges },
    startedAt
  });
  if (!canResume) writeWikiSearchRebuildCheckpoint(db, checkpointSnapshot());
  try {
  while (processed < total) {
    throwIfSearchProjectionCanceled(input);
    const docs = db.prepare(
      `SELECT * FROM wiki_docs
       WHERE status = 'active' AND doc_pk > ?
       ORDER BY doc_pk
       LIMIT ?`
    ).all(lastDocPk, batchSize * pipelineDepth);
    if (!docs.length) break;
    const docBatches = [];
    for (let index = 0; index < docs.length; index += batchSize) {
      docBatches.push(docs.slice(index, index + batchSize));
    }
    const snapshotBatches = docBatches.map((docBatch) => searchProjectionSnapshots(db, docBatch.map((doc) => ({
      queue: { id: '', doc_id: doc.id, op: 'upsert', updated_at: '' },
      doc
    }))));
    const results = await projectWikiSearchDocumentBatches(dataRoot, snapshotBatches, cfg, {
      ...tableOptions,
      channelsMask: rebuildChannelsMask,
      embedMissingVectors: !lexicalFirst && input.embedMissingVectors !== false,
      appendOnly: !resumeCleanupPending,
      writeBatchSize,
      embeddingBatchSize,
      pipelineDepth,
      shouldCancel: input.shouldCancel,
      onStage: (phase, meta) => emitSearchProjectionProgress(input, {
        current: processed,
        total,
        processed,
        remaining: Math.max(0, total - processed),
        phase,
        executionMode,
        resumed: Boolean(canResume),
        ...meta
      })
    });
    for (let index = 0; index < docBatches.length; index += 1) {
      throwIfSearchProjectionCanceled(input);
      const docBatch = docBatches[index];
      const result = results[index] || {};
      processed += docBatch.length;
      chunks += Number(result.chunkCount || 0);
      vectors += Number(result.vectorCount || 0);
      embeddedVectors += Number(result.embeddedVectorCount || 0);
      missingVectors += Number(result.missingVectorCount || 0);
      edges += Number(result.edgeCount || 0);
      warnings.push(...(result.warnings || []));
      if ((result.warnings || []).some((warning) => warning?.code === 'projection_vector_failed')) {
        for (const doc of docBatch) if (doc.layer === 'wiki') vectorFailureDocIds.add(String(doc.id || ''));
      }
      lastDocPk = Math.max(lastDocPk, ...docBatch.map((doc) => Number(doc.doc_pk || 0)));
      resumeCleanupPending = false;
      writeWikiSearchRebuildCheckpoint(db, checkpointSnapshot());
      const elapsedMs = Math.max(1, Date.now() - rebuildStartedMs);
      const docsPerSecond = processed * 1000 / elapsedMs;
      emitSearchProjectionProgress(input, {
        current: processed,
        total,
        processed,
        remaining: Math.max(0, total - processed),
        phase: 'search_projection_rebuild',
        executionMode,
        resumed: Boolean(canResume),
        elapsedMs,
        docsPerSecond,
        etaMs: docsPerSecond > 0 ? Math.round(Math.max(0, total - processed) * 1000 / docsPerSecond) : 0
      });
    }
  }
  const expectedDocuments = db.prepare(
    `SELECT id, path, revision, content_hash, status, layer
     FROM wiki_docs WHERE status = 'active' ORDER BY doc_pk`
  ).all();
  await finalizeWikiSearchGeneration(dataRoot, generation, cfg, {
    optimize: true,
    optimizeVectors: !lexicalFirst,
    onPhase: (phase) => emitSearchProjectionProgress(input, {
      current: processed,
      total,
      processed,
      remaining: Math.max(0, total - processed),
      phase,
      executionMode,
      resumed: Boolean(canResume)
    })
  });
  emitSearchProjectionProgress(input, {
    current: processed, total, processed, remaining: 0,
    phase: 'verifying', executionMode, resumed: Boolean(canResume)
  });
  const verification = await verifyWikiSearchGeneration(dataRoot, generation, expectedDocuments, cfg);
  if (!verification.ok) {
    const err: any = new Error(`wiki_search_rebuild_verification_failed:${verification.errors.join('|')}`);
    err.code = 'wiki_search_rebuild_verification_failed';
    throw err;
  }
  const projectionHash = sha256(JSON.stringify({ generation, total, chunks, vectors, edges }));
  emitSearchProjectionProgress(input, {
    current: processed, total, processed, remaining: 0,
    phase: 'cutover', executionMode, resumed: Boolean(canResume)
  });
  const manifest = await writeActiveWikiSearchManifest(dataRoot, generation, cfg, {
    vectorsEnabled: isWikiEmbeddingEnabled(cfg),
    projectionHash
  });
  const activatedManifest = await readActiveWikiSearchManifest(dataRoot, cfg, { fresh: true });
  if (!activatedManifest || Number(activatedManifest.generation || 0) !== generation) {
    throw new Error('wiki_search_manifest_invalid:cutover_generation_mismatch');
  }
  const verifiedAt = isoNow();
  db.transaction(() => {
    db.prepare(
      `UPDATE wiki_search_state
       SET schema_version = ?, active_generation = ?, building_generation = 0,
           requires_full_rebuild = 0, reason = '', active_manifest_json = ?,
           last_verified_at = ?, updated_at = ?
       WHERE id = 1`
    ).run(WIKI_SEARCH_SCHEMA_VERSION, generation, JSON.stringify(manifest), verifiedAt, verifiedAt);
    const upsertDocState = db.prepare(
      `INSERT INTO wiki_search_doc_state(
         doc_id, target_revision, target_hash, target_generation,
         lexical_status, vector_status, graph_status, head_status,
         indexed_revision, indexed_hash, last_error, updated_at
       ) VALUES (?, ?, ?, ?, 'synced', ?, 'synced', 'synced', ?, ?, ?, ?)
       ON CONFLICT(doc_id) DO UPDATE SET
         target_revision = excluded.target_revision,
         target_hash = excluded.target_hash,
         target_generation = excluded.target_generation,
         lexical_status = excluded.lexical_status,
         vector_status = excluded.vector_status,
         graph_status = excluded.graph_status,
         head_status = excluded.head_status,
         indexed_revision = excluded.indexed_revision,
         indexed_hash = excluded.indexed_hash,
         last_error = excluded.last_error,
         updated_at = excluded.updated_at`
    );
    for (const doc of expectedDocuments) {
      const vectorFailed = vectorFailureDocIds.has(String(doc.id || ''));
      const vectorStatus = doc.layer !== 'wiki' || !isWikiEmbeddingEnabled(cfg)
        ? 'skipped'
        : lexicalFirst ? 'pending' : vectorFailed ? 'failed' : 'synced';
      upsertDocState.run(
        doc.id, doc.revision, doc.content_hash, generation, vectorStatus,
        doc.revision, doc.content_hash, vectorFailed ? 'projection_vector_failed' : '', verifiedAt
      );
    }
    db.prepare(
      `DELETE FROM search_index_sync_queue
       WHERE updated_at <= ? AND doc_id NOT IN (
         SELECT doc_id FROM wiki_search_doc_state WHERE vector_status = 'failed'
       ) AND (
         op = 'delete' OR EXISTS (
           SELECT 1 FROM wiki_docs d
           WHERE d.id = search_index_sync_queue.doc_id
             AND d.revision = search_index_sync_queue.target_revision
             AND d.content_hash = search_index_sync_queue.target_content_hash
         )
       )`
    ).run(startedAt);
    if (lexicalFirst) {
      const queueVector = db.prepare(
        `INSERT INTO search_index_sync_queue(
           id, doc_id, op, target_revision, target_content_hash, target_path, target_layer,
           required_mask, attempts, last_error, created_at, updated_at
         ) VALUES (?, ?, 'upsert', ?, ?, ?, ?, ?, 0, '', ?, ?)
         ON CONFLICT(doc_id) DO UPDATE SET
           op = 'upsert',
           target_revision = excluded.target_revision,
           target_content_hash = excluded.target_content_hash,
           target_path = excluded.target_path,
           target_layer = excluded.target_layer,
           required_mask = search_index_sync_queue.required_mask | excluded.required_mask,
           attempts = 0,
           last_error = '',
           updated_at = excluded.updated_at`
      );
      for (const doc of expectedDocuments) {
        if (doc.layer !== 'wiki') continue;
        queueVector.run(
          randomId('sisq'), doc.id, doc.revision, doc.content_hash,
          String(doc.path || ''), doc.layer, WIKI_SEARCH_CHANNEL_MASK.vector,
          verifiedAt, verifiedAt
        );
      }
    }
    db.prepare('DELETE FROM wiki_search_rebuild_checkpoint WHERE id = 1 AND generation = ?').run(generation);
  })();
  return {
    ok: true,
    fullRebuild: true,
    generation,
    executionMode,
    resumed: Boolean(canResume),
    processed,
    failed: 0,
    skipped: 0,
    remaining: pendingSearchIndexSyncCount(db),
    chunks,
    vectors,
    embeddedVectors,
    missingVectors,
    edges,
    warnings,
    manifest: activatedManifest,
    verification
  };
  } catch (err) {
    const canceled = String(err?.code || err?.message || err || '').includes('job_canceled');
    writeWikiSearchRebuildCheckpoint(db, checkpointSnapshot(canceled ? 'paused' : 'failed'));
    throw err;
  }
}

async function retrySearchIndexQueueUnlocked(dataRoot, input: any = {}, config = {}) {
  const cfg = normalizeConfig(config);
  const db = openWikiDb(dataRoot, cfg);
  let manifest = await readActiveWikiSearchManifest(dataRoot, cfg).catch(() => null);
  let state = wikiSearchState(db);
  if (manifest && Number(state.activeGeneration || 0) !== Number(manifest.generation || 0)) {
    const diagnostics = await getWikiSearchDiagnostics(dataRoot, cfg).catch(() => null);
    if (diagnostics?.ready) {
      const reconciledAt = isoNow();
      db.prepare(
        `UPDATE wiki_search_state
         SET schema_version = ?, active_generation = ?, building_generation = 0,
             requires_full_rebuild = 0, reason = '', active_manifest_json = ?,
             last_verified_at = ?, updated_at = ?
         WHERE id = 1`
      ).run(
        WIKI_SEARCH_SCHEMA_VERSION,
        manifest.generation,
        JSON.stringify(manifest),
        reconciledAt,
        reconciledAt
      );
      state = wikiSearchState(db);
    }
  }
  if (!manifest || state.requiresFullRebuild || Number(state.activeGeneration || 0) <= 0
      || (cfg.searchSyncMode !== 'manual' && isWikiEmbeddingEnabled(cfg) && !wikiSearchEmbeddingMatches(manifest, cfg))) {
    return rebuildWikiSearchIndexUnlocked(dataRoot, { ...input, reason: state.reason || 'search_index_not_ready' }, cfg);
  }
  const limit = Math.max(1, Math.floor(Number(input.limit || 100)));
  const vectorsTable = wikiSearchEmbeddingMatches(manifest, cfg) ? manifest.vectors_table : '';
  const options = {
    generation: manifest.generation,
    chunksTable: manifest.chunks_table,
    vectorsTable,
    embedMissingVectors: Boolean(vectorsTable),
    edgesTable: manifest.edges_table,
    headsTable: manifest.heads_table,
    embeddingBatchSize: input.embeddingBatchSize || input.embedding_batch_size || 0,
    writeBatchSize: input.writeBatchSize || input.write_batch_size || 0,
    pipelineDepth: input.pipelineDepth || input.pipeline_depth || cfg.searchProjectionPipelineDepth || 2,
    shouldCancel: input.shouldCancel,
    onStage: (phase, meta) => emitSearchProjectionProgress(input, {
      phase,
      current: processed + failed,
      total: Math.max(selectedTotal, Number(input.progressTotal || 0)),
      processed,
      failed,
      remaining: pendingSearchIndexSyncCount(db),
      ...meta
    })
  };
  let processed = 0;
  let failed = 0;
  let selectedTotal = 0;
  const errors = [];
  const warnings = [];
  const batchSize = Math.max(1, Math.min(64, Number(input.batchSize || input.batch_size || 16)));
  while (selectedTotal < limit) {
    throwIfSearchProjectionCanceled(input);
    const selected = readSearchIndexQueueBatch(
      db,
      Math.min(1000, limit - selectedTotal),
      input.preferDocId || input.prefer_doc_id || input.docId || input.doc_id
    );
    if (!selected.length) break;
    selectedTotal += selected.length;
    const failedBefore = failed;
    const upserts = selected.filter((item) => item.queue.op !== 'delete' && item.doc);
    const deletes = selected.filter((item) => item.queue.op === 'delete' || !item.doc);
    const phaseGroups = new Map();
    for (const item of upserts) {
      const requiredMask = Math.max(0, Number(item.queue.required_mask || 0));
      const phaseMask = requiredMask & WIKI_SEARCH_PRIMARY_MASK
        ? requiredMask & WIKI_SEARCH_PRIMARY_MASK
        : requiredMask & WIKI_SEARCH_CHANNEL_MASK.vector;
      if (!phaseMask) continue;
      if (!phaseGroups.has(phaseMask)) phaseGroups.set(phaseMask, []);
      phaseGroups.get(phaseMask).push(item);
    }
    const orderedGroups = Array.from(phaseGroups.entries()).sort((a: any, b: any) => {
      const aVector = (Number(a[0]) & WIKI_SEARCH_PRIMARY_MASK) === 0;
      const bVector = (Number(b[0]) & WIKI_SEARCH_PRIMARY_MASK) === 0;
      return Number(aVector) - Number(bVector);
    });
    for (const [phaseMaskValue, group] of orderedGroups as any) {
      const phaseMask = Number(phaseMaskValue || 0);
      const batches = [];
      for (let index = 0; index < group.length; index += batchSize) batches.push(group.slice(index, index + batchSize));
      const acknowledgedBatches = new Set();
      const onBatchCommitted = (result, index) => {
        if (Array.isArray(result?.warnings)) warnings.push(...result.warnings);
        const batch = batches[index];
        const channelFailure = (result?.warnings || []).find((warning) =>
          phaseMask & WIKI_SEARCH_CHANNEL_MASK.vector
            ? warning?.code === 'projection_vector_failed'
            : warning?.channel !== 'vector_cache'
        );
        if (channelFailure) {
          for (const item of batch) errors.push({
            id: item.queue.id,
            error: markSearchProjectionFailure(db, item, channelFailure, phaseMask)
          });
          failed += batch.length;
        } else {
          for (const item of batch) {
            if (markSearchProjectionSuccess(db, item, manifest.generation, result, phaseMask)) processed += 1;
          }
        }
        acknowledgedBatches.add(index);
        emitSearchProjectionProgress(input, {
          current: processed + failed,
          total: Math.max(selectedTotal, Number(input.progressTotal || 0)),
          processed, failed, remaining: pendingSearchIndexSyncCount(db), phase: 'search_projection_drain'
        });
      };
      try {
        await projectWikiSearchDocumentBatches(
          dataRoot,
          batches.map((batch) => searchProjectionSnapshots(db, batch)),
          cfg,
          { ...options, channelsMask: phaseMask, onBatchCommitted }
        );
      } catch (err) {
        if (String(err?.code || err?.message || err).includes('job_canceled')) throw err;
        for (const [index, batch] of batches.entries()) {
          if (acknowledgedBatches.has(index)) continue;
          for (const item of batch) errors.push({
            id: item.queue.id,
            error: markSearchProjectionFailure(db, item, err, phaseMask)
          });
          failed += batch.length;
        }
      }
    }
    for (let index = 0; index < deletes.length; index += batchSize) {
      throwIfSearchProjectionCanceled(input);
      const batch = deletes.slice(index, index + batchSize);
      try {
        await projectWikiSearchDeletes(dataRoot, batch.map((item) => item.queue), cfg, options);
        for (const item of batch) {
          if (markSearchProjectionSuccess(db, item, manifest.generation, { vectorSkipped: true }, item.queue.required_mask)) processed += 1;
        }
      } catch (err) {
        for (const item of batch) errors.push({
          id: item.queue.id,
          error: markSearchProjectionFailure(db, item, err, item.queue.required_mask)
        });
        failed += batch.length;
      }
    }
    const remaining = pendingSearchIndexSyncCount(db);
    emitSearchProjectionProgress(input, {
      current: processed + failed,
      total: Math.min(limit, selectedTotal + remaining),
      processed,
      failed,
      remaining,
      phase: 'search_projection_drain'
    });
    if (failed > failedBefore) break;
  }
  if (selectedTotal <= 0) {
    return { ok: true, processed: 0, failed: 0, skipped: 0, remaining: 0, generation: manifest.generation };
  }
  const optimizeVectors = selectedTotal >= Math.max(1, Number(cfg.searchOptimizeWriteBatchThreshold || 20));
  await finalizeWikiSearchGeneration(dataRoot, manifest.generation, cfg, { optimize: true, optimizeVectors }).catch((err) => {
    errors.push({ id: '', error: err?.message || String(err || '') });
  });
  const remaining = pendingSearchIndexSyncCount(db);
  const result = { ok: failed === 0, processed, failed, skipped: 0, remaining, generation: manifest.generation, errors, warnings };
  emitSearchProjectionProgress(input, { current: processed + failed, total: selectedTotal, processed, failed, remaining, phase: 'search_projection_drain' });
  return result;
}

async function retrySearchIndexQueue(dataRoot, input: any = {}, config = {}) {
  const cfg = normalizeConfig(config);
  return withSearchProjectionLock(dataRoot, cfg, () => retrySearchIndexQueueUnlocked(dataRoot, input, cfg));
}

async function rebuildWikiSearchIndex(dataRoot, input: any = {}, config = {}) {
  const cfg = normalizeConfig(config);
  return withSearchProjectionLock(dataRoot, cfg, () => rebuildWikiSearchIndexUnlocked(dataRoot, input, cfg));
}

function wikiLintFinding(code, severity, row, message, meta: any = {}) {
  const docId = String(row?.doc_id || row?.id || '').trim();
  const pathValue = String(row?.path || row?.wiki_path || row?.target_path || '').trim();
  const normalizedMeta = asObject(meta);
  const id = `lint_${sha256(JSON.stringify([code, docId, pathValue, message, normalizedMeta])).slice(0, 24)}`;
  return {
    id,
    code: String(code),
    severity: String(severity || 'warning'),
    doc_id: docId,
    path: pathValue,
    message: String(message || code),
    meta: normalizedMeta
  };
}

function parseWikiSchemaRules(schemaBody) {
  const rules: any = {
    allowedTypes: [...DEFAULT_WIKI_SCHEMA_RULES.allowedTypes],
    allowedCategories: [...DEFAULT_WIKI_SCHEMA_RULES.allowedCategories],
    allowedManagementModes: [...DEFAULT_WIKI_SCHEMA_RULES.allowedManagementModes],
    requiredFields: [...DEFAULT_WIKI_SCHEMA_RULES.requiredFields],
    evidenceRequiredForClaims: true
  };
  const body = String(schemaBody || '');
  const block = body.match(/```(?:wiki-rules|wiki_rules)\s*([\s\S]*?)```/i);
  if (block) {
    try {
      const parsed = asObject(JSON.parse(block[1]));
      for (const key of ['allowedTypes', 'allowedCategories', 'allowedManagementModes', 'requiredFields']) {
        if (Array.isArray(parsed[key])) rules[key] = [...new Set(parsed[key].map((value) => String(value || '').trim()).filter(Boolean))];
      }
      if (Object.prototype.hasOwnProperty.call(parsed, 'evidenceRequiredForClaims')) {
        rules.evidenceRequiredForClaims = parsed.evidenceRequiredForClaims !== false;
      }
    } catch {
      rules.parseError = 'invalid wiki-rules JSON block';
    }
  }
  return rules;
}

function wikiLintScope(input: any = {}) {
  const rawPaths = Array.isArray(input.paths)
    ? input.paths
    : input.path != null
      ? [input.path]
      : [];
  const paths = new Set(rawPaths.map((value) => String(value?.path || value || '').trim()).filter(Boolean));
  const layer = String(input.layer || '').trim();
  return {
    paths,
    layer,
    scoped: paths.size > 0 || Boolean(layer),
    matches(row: any = {}) {
      const rowPath = String(row.path || row.wiki_path || '').trim();
      const rowLayer = String(row.layer || (rowPath.startsWith('wiki/') ? 'wiki' : rowPath.startsWith('raw/') ? 'raw' : '')).trim();
      if (paths.size && !paths.has(rowPath)) return false;
      if (layer && rowLayer !== layer) return false;
      return true;
    }
  };
}

function schemaViolation(row, rule, field, message, meta: any = {}) {
  return wikiLintFinding('schema_violation', 'error', row, message, { rule, field, ...meta });
}

function runWikiLint(dataRoot, input: any = {}, config = {}) {
  return withDb(dataRoot, config, (db) => db.transaction(() => {
    const scope = wikiLintScope(input);
    const findings = [];
    const dependencyRows = db.prepare(
      `SELECT * FROM (
       SELECT wiki.id AS doc_id, wiki.path AS path, wiki.layer AS layer, sl.raw_path AS raw_path, sl.raw_revision AS raw_revision, sl.raw_hash AS raw_hash,
              raw.source_revision AS current_raw_revision, raw.content_hash AS current_raw_hash,
              CASE WHEN raw.id IS NULL THEN 0 ELSE 1 END AS raw_exists, 'source_link' AS dependency_type
       FROM wiki_source_links sl
       JOIN wiki_docs wiki ON wiki.id = sl.wiki_doc_id AND wiki.status = 'active'
       LEFT JOIN wiki_docs raw ON raw.path = sl.raw_path AND raw.layer = 'raw'
       WHERE raw.id IS NULL OR sl.raw_revision != raw.source_revision OR sl.raw_hash != raw.content_hash
       UNION ALL
       SELECT wiki.id AS doc_id, wiki.path AS path, wiki.layer AS layer, ev.source_path AS raw_path,
              ev.source_revision AS raw_revision, ev.source_hash AS raw_hash,
              raw.source_revision AS current_raw_revision, raw.content_hash AS current_raw_hash,
              CASE WHEN raw.id IS NULL THEN 0 ELSE 1 END AS raw_exists, 'evidence' AS dependency_type
       FROM wiki_evidence ev
       JOIN wiki_docs wiki ON wiki.id = ev.doc_id AND wiki.status = 'active'
       LEFT JOIN wiki_docs raw ON raw.path = ev.source_path AND raw.layer = 'raw'
       WHERE ev.source_path LIKE 'raw/%'
         AND (raw.id IS NULL OR ev.source_revision != raw.source_revision OR ev.source_hash != raw.content_hash)
       ) dependencies
       ORDER BY path, raw_path`
    ).all();
    const staleByKey = new Map();
    for (const row of dependencyRows) {
      if (!scope.matches(row)) continue;
      const key = `${row.doc_id}|${row.raw_path}`;
      const existing = staleByKey.get(key);
      staleByKey.set(key, existing ? { ...existing, dependency_type: `${existing.dependency_type},${row.dependency_type}` } : row);
    }
    const staleRows = [...staleByKey.values()];
    const staleDocIds = new Set(staleRows.map((row) => row.doc_id));
    const activeWikiDocs = db.prepare("SELECT * FROM wiki_docs WHERE layer = 'wiki' AND status = 'active' ORDER BY path").all();
    const setFreshness = db.prepare('UPDATE wiki_docs SET freshness_status = ?, updated_at = ? WHERE id = ?');
    const freshnessNow = isoNow();
    for (const doc of activeWikiDocs) {
      if (!scope.matches(doc) || doc.freshness_status === 'conflict') continue;
      const next = staleDocIds.has(doc.id) ? 'needs_refresh' : 'current';
      if (doc.freshness_status !== next) {
        setFreshness.run(next, freshnessNow, doc.id);
        queueSearchIndex(db, { ...doc, freshness_status: next, updated_at: freshnessNow }, 'upsert', { requiredMask: 9 });
      }
    }
    for (const row of staleRows) {
      findings.push(wikiLintFinding('stale_dependency', 'error', row,
        `Source dependency is stale: ${row.raw_path}`, {
          rawPath: row.raw_path,
          linkedRevision: Number(row.raw_revision || 0),
          currentRevision: Number(row.current_raw_revision || 0),
          linkedHash: row.raw_hash || '',
          currentHash: row.current_raw_hash || '',
          sourceExists: Boolean(row.raw_exists),
          dependencyType: row.dependency_type
        }));
    }

    const orphanRows = db.prepare(
      `SELECT d.id AS doc_id, d.path, d.layer, d.type FROM wiki_docs d
       WHERE d.layer = 'wiki' AND d.status = 'active'
         AND NOT EXISTS (SELECT 1 FROM wiki_source_links sl WHERE sl.wiki_doc_id = d.id)
         AND NOT EXISTS (
           SELECT 1 FROM wiki_links l
           LEFT JOIN wiki_docs from_doc ON from_doc.id = l.from_doc_id
           WHERE l.from_doc_id = d.id
              OR ((l.to_doc_id = d.id OR l.target_path = d.path) AND from_doc.layer = 'wiki')
         )
       ORDER BY d.path`
    ).all().filter((row) => scope.matches(row));
    for (const row of orphanRows) findings.push(wikiLintFinding('orphan_page', 'warning', row,
      `Wiki page has no source dependency or wiki links: ${row.path}`, { type: row.type }));

    const brokenRows = db.prepare(
      `SELECT d.id AS doc_id, d.path, d.layer, l.target_path
       FROM wiki_links l JOIN wiki_docs d ON d.id = l.from_doc_id
       LEFT JOIN wiki_docs target ON target.path = l.target_path
       WHERE d.status = 'active' AND d.layer = 'wiki' AND target.id IS NULL
       ORDER BY d.path, l.target_path`
    ).all().filter((row) => scope.matches(row));
    for (const row of brokenRows) findings.push(wikiLintFinding('broken_link', 'error', row,
      `Broken wiki link: ${row.target_path}`, { targetPath: row.target_path }));

    const titleGroups = new Map();
    const pathGroups = new Map();
    for (const row of activeWikiDocs.map((doc) => ({ ...doc, doc_id: doc.id }))) {
      const titleKey = normalizeBodyText(row.title).toLowerCase().replace(/[^a-z0-9\u3131-\uD79D]+/g, ' ').trim();
      const pathKey = wikiPathSlug(row.path).replace(/[-_.\s]+/g, '').toLowerCase();
      if (titleKey) titleGroups.set(titleKey, [...(titleGroups.get(titleKey) || []), row]);
      if (pathKey) pathGroups.set(pathKey, [...(pathGroups.get(pathKey) || []), row]);
    }
    for (const [key, rows] of titleGroups) {
      if (rows.length < 2) continue;
      for (const row of rows.filter((item) => scope.matches(item))) findings.push(wikiLintFinding('duplicate_title', 'warning', row,
        `Duplicate wiki title: ${row.title}`, { normalizedTitle: key, paths: rows.map((item) => item.path) }));
    }
    for (const [key, rows] of pathGroups) {
      if (rows.length < 2) continue;
      for (const row of rows.filter((item) => scope.matches(item))) findings.push(wikiLintFinding('duplicate_path_like', 'warning', row,
        `Wiki paths have the same normalized slug: ${key}`, { normalizedPath: key, paths: rows.map((item) => item.path) }));
    }

    const missingEvidenceRows = db.prepare(
      `SELECT d.id AS doc_id, d.path, d.layer, c.claim_id, c.claim_text
       FROM wiki_claims c JOIN wiki_docs d ON d.id = c.doc_id
       LEFT JOIN wiki_evidence e ON e.doc_id = c.doc_id AND e.claim_id = c.claim_id
       WHERE d.status = 'active' AND d.layer = 'wiki' AND c.status != 'unsupported' AND e.id IS NULL
       ORDER BY d.path, c.claim_id`
    ).all().filter((row) => scope.matches(row));
    for (const row of missingEvidenceRows) findings.push(wikiLintFinding('missing_evidence', 'error', row,
      `Claim has no evidence: ${row.claim_id}`, { claimId: row.claim_id, claimText: row.claim_text }));

    const searchIndexRows = db.prepare(
      `SELECT d.id AS doc_id, d.path, d.layer, d.revision,
              COALESCE(s.vector_status, 'pending') AS vector_status,
              COALESCE(s.indexed_revision, 0) AS indexed_revision
       FROM wiki_docs d
       LEFT JOIN wiki_search_doc_state s ON s.doc_id = d.id
       WHERE d.layer = 'wiki' AND d.status = 'active'
         AND (s.doc_id IS NULL OR s.vector_status IN ('pending', 'failed') OR s.indexed_revision != d.revision)
       ORDER BY d.path`
    ).all().filter((row) => scope.matches(row));
    for (const row of searchIndexRows) findings.push(wikiLintFinding('search_index_mismatch', row.vector_status === 'failed' ? 'error' : 'warning', row,
      `Search index is not synchronized for revision ${row.revision}`, {
        vectorStatus: row.vector_status,
        revision: Number(row.revision || 0),
        indexedRevision: Number(row.indexed_revision || 0)
      }));

    const schema = getDocByPath(db, 'schema.md');
    const rules = parseWikiSchemaRules(schema?.body_markdown || '');
    if (rules.parseError && (!scope.scoped || scope.paths.has('schema.md'))) {
      findings.push(schemaViolation({ id: schema?.id || '', doc_id: schema?.id || '', path: 'schema.md', layer: 'schema' },
        'rules_parse', 'schema', rules.parseError));
    }
    const allowedTypes = new Set(rules.allowedTypes);
    const allowedCategories = new Set(rules.allowedCategories);
    const allowedModes = new Set(rules.allowedManagementModes);
    for (const doc of activeWikiDocs.filter((row) => scope.matches(row))) {
      const row = { ...doc, doc_id: doc.id };
      if (!allowedTypes.has(doc.type)) findings.push(schemaViolation(row, 'allowedTypes', 'type',
        `Type is not allowed by schema.md: ${doc.type}`, { value: doc.type, allowed: [...allowedTypes] }));
      if (!allowedCategories.has(doc.category)) findings.push(schemaViolation(row, 'allowedCategories', 'category',
        `Category is not allowed by schema.md: ${doc.category || '(empty)'}`, { value: doc.category, allowed: [...allowedCategories] }));
      if (!allowedModes.has(doc.management_mode)) findings.push(schemaViolation(row, 'allowedManagementModes', 'managementMode',
        `Management mode is not allowed by schema.md: ${doc.management_mode}`, { value: doc.management_mode, allowed: [...allowedModes] }));
      for (const field of rules.requiredFields) {
        const value = field === 'bodyMarkdown' || field === 'body_markdown'
          ? doc.body_markdown
          : field === 'managementMode' || field === 'management_mode'
            ? doc.management_mode
            : doc[field];
        if (String(value || '').trim()) continue;
        findings.push(schemaViolation(row, 'requiredFields', field,
          `Required schema field is missing: ${field}`, { requiredFields: rules.requiredFields }));
      }
    }
    if (rules.evidenceRequiredForClaims) {
      for (const row of missingEvidenceRows) findings.push(schemaViolation(row, 'evidenceRequiredForClaims', 'evidence',
        `Schema requires evidence for claim ${row.claim_id}`, { claimId: row.claim_id }));
    }

    findings.sort((a, b) => (
      a.code.localeCompare(b.code) || a.path.localeCompare(b.path) || a.message.localeCompare(b.message) || a.id.localeCompare(b.id)
    ));
    const runId = `lintrun_${sha256(JSON.stringify([input, findings.map((row) => [row.id, row.code, row.path])])).slice(0, 20)}`;
    const now = isoNow();
    if (!scope.scoped) {
      db.prepare("UPDATE wiki_lint_findings SET status = 'resolved', resolved_at = ? WHERE status = 'open'").run(now);
    } else {
      const open = db.prepare("SELECT id, path FROM wiki_lint_findings WHERE status = 'open'").all();
      const resolve = db.prepare("UPDATE wiki_lint_findings SET status = 'resolved', resolved_at = ? WHERE id = ?");
      for (const row of open) {
        const doc = getDocByPath(db, row.path);
        if (scope.matches({ ...row, layer: doc?.layer || '' })) resolve.run(now, row.id);
      }
    }
    const upsert = db.prepare(
      `INSERT INTO wiki_lint_findings(
        id, run_id, code, severity, doc_id, path, message, meta_json, status, created_at, resolved_at
      ) VALUES (
        @id, @run_id, @code, @severity, @doc_id, @path, @message, @meta_json, 'open', @created_at, ''
      ) ON CONFLICT(id) DO UPDATE SET
        run_id = excluded.run_id, code = excluded.code, severity = excluded.severity,
        doc_id = excluded.doc_id, path = excluded.path, message = excluded.message,
        meta_json = excluded.meta_json, status = 'open', resolved_at = ''`
    );
    for (const finding of findings) upsert.run({
      ...finding,
      run_id: runId,
      meta_json: JSON.stringify(finding.meta || {}),
      created_at: now
    });
    const bySeverity = {};
    const byCode = {};
    for (const finding of findings) {
      bySeverity[finding.severity] = Number(bySeverity[finding.severity] || 0) + 1;
      byCode[finding.code] = Number(byCode[finding.code] || 0) + 1;
    }
    appendEvent(db, 'wiki_lint', '', `Wiki lint found ${findings.length} findings`, {
      run_id: runId,
      total: findings.length,
      by_severity: bySeverity,
      by_code: byCode,
      scope: { paths: [...scope.paths], layer: scope.layer }
    });
    appendLog(db, 'lint', 'Wiki maintenance', [
      `Found ${findings.length} issues.`,
      ...Object.entries(byCode).map(([code, count]) => `${code}: ${count}`)
    ]);
    return {
      runId,
      scope: { paths: [...scope.paths], layer: scope.layer },
      summary: { total: findings.length, bySeverity, byCode },
      findings: findings.map((finding) => ({
        id: finding.id,
        runId,
        severity: finding.severity,
        code: finding.code,
        docId: finding.doc_id,
        path: finding.path,
        message: finding.message,
        meta: finding.meta,
        status: 'open',
        createdAt: now
      }))
    };
  })());
}

function wikiStats(dataRoot, config: any = {}, { includeWikiCoverage = false } = {}) {
  const cfg = normalizeConfig(config);
  return withDb(dataRoot, cfg, (db) => db.transaction(() => {
    const byLayer = db.prepare('SELECT layer, COUNT(*) AS count FROM wiki_docs GROUP BY layer').all();
    const byType = db.prepare('SELECT type, COUNT(*) AS count FROM wiki_docs GROUP BY type').all();
    const searchPending = pendingSearchIndexSyncCount(db);
    const searchState = wikiSearchState(db);
    const searchChannelState = db.prepare(
      `SELECT
         SUM(CASE WHEN lexical_status = 'synced' AND head_status = 'synced' THEN 1 ELSE 0 END) AS searchable,
         SUM(CASE WHEN lexical_status = 'pending' OR head_status = 'pending' THEN 1 ELSE 0 END) AS lexical_pending,
         SUM(CASE WHEN vector_status = 'pending' THEN 1 ELSE 0 END) AS vector_pending,
         SUM(CASE WHEN vector_status = 'synced' THEN 1 ELSE 0 END) AS vector_synced,
         SUM(CASE WHEN vector_status = 'skipped' THEN 1 ELSE 0 END) AS vector_skipped
       FROM wiki_search_doc_state`
    ).get() || {};
    const searchFailed = Number(db.prepare(
      `SELECT COUNT(*) AS n FROM wiki_search_doc_state
       WHERE lexical_status = 'failed' OR vector_status = 'failed'
          OR graph_status = 'failed' OR head_status = 'failed'`
    ).get().n || 0);
    // Only the UI requests per-Wiki coverage. Search workers also read the all-layer queue counters.
    const wikiCoverage = includeWikiCoverage ? db.prepare(
      `SELECT COUNT(*) AS searchWikiSearchable,
              COUNT(*) FILTER (WHERE s.vector_status = 'synced') AS searchWikiVectorSynced,
              (SELECT COUNT(*) FROM search_index_sync_queue q JOIN wiki_docs queued ON queued.id = q.doc_id
               WHERE queued.layer = 'wiki' AND queued.status = 'active' AND q.op = 'upsert'
                 AND (q.required_mask & ${WIKI_SEARCH_PRIMARY_MASK}) = 0
                 AND (q.required_mask & ${WIKI_SEARCH_CHANNEL_MASK.vector}) != 0) AS searchWikiVectorQueued
       FROM wiki_docs d JOIN wiki_search_doc_state s ON s.doc_id = d.id
       WHERE d.layer = 'wiki' AND d.status = 'active'
         AND (d.freshness_status = 'current' OR (? AND d.freshness_status != 'conflict'))
         AND s.lexical_status = 'synced' AND s.head_status = 'synced'
         AND s.target_generation = ? AND s.target_generation > 0
         AND s.indexed_revision = d.revision AND s.indexed_hash = d.content_hash`
    ).get(cfg.includeNeedsRefreshInRag === true ? 1 : 0, searchState.activeGeneration) : {};
    return {
      byLayer,
      byType,
      ...wikiCoverage,
      searchPending,
      searchSearchable: Number(searchChannelState.searchable || 0),
      searchLexicalPending: Number(searchChannelState.lexical_pending || 0),
      searchVectorPending: Number(searchChannelState.vector_pending || 0),
      searchVectorSynced: Number(searchChannelState.vector_synced || 0),
      searchVectorSkipped: Number(searchChannelState.vector_skipped || 0),
      searchState,
      searchSupport: searchIndexSupport(),
      searchFailed
    };
  })());
}

module.exports = {
  knowledgeStoreInternals: {
    openWikiDb, insertDocRow, updateDocRow, getDocById, createWikiChangeSetInDb,
    rebuildWikiIndex, appendEvent, appendLog, importKbFolderRows
  },
  DEFAULT_WIKI_CONFIG,
  wikiDbPath,
  initWiki,
  seedBundledDefaultWiki,
  createWikiDoc,
  updateWikiDoc,
  moveWikiDoc,
  moveAndUpdateWikiDoc,
  moveWikiDocs,
  reorderWikiDocs,
  reorderWikiFolders,
  deleteWikiDoc,
  deleteWikiDocs,
  listWikiFolders,
  listWikiTreeChildren,
  createWikiFolder,
  renameWikiFolder,
  moveWikiFolder,
  deleteWikiFolder,
  importMarkdownFolder,
  listWikiDocs,
  listWikiEvidencePage,
  getWikiDoc,
  addRawSource,
  replaceRawSource,
  suggestSplit,
  materializeRawSourceWithLlm,
  draftWikiEditWithLlm,
  createWikiChangeSet,
  listWikiChangeSets,
  getWikiChangeSet,
  applyWikiChangeSet,
  rejectWikiChangeSet,
  runWikiLint,
  searchWikiDocs,
  queryWiki,
  relatedWikiDocs,
  exportMarkdown,
  exportKbZip,
  importKbZip,
  retrySearchIndexQueue,
  rebuildWikiSearchIndex,
  scheduleSearchProjectionDrain,
  setBackgroundSearchProjectionRunner,
  pauseBackgroundSearchProjectionDrains,
  resumeBackgroundSearchProjectionDrains,
  stopBackgroundSearchProjectionDrains,
  wikiStats,
  slugify,
  sha256
};
