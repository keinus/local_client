const fs = require('node:fs');
const path = require('node:path');
const { ensureAgenticHome, assertInsideAgenticHome } = require('./privateHome');
const { extractDocumentText, isExtractableDocument } = require('./documentExtract');

const DOCS_CONFIG_FILE = 'docs-folder.json';
const DOCS_CACHE_TTL_MS = 15000;
const DOCS_MAX_FILES = 10000;
const DOCS_MAX_FILE_BYTES = 2 * 1024 * 1024;
const DOCS_DEFAULT_READ_CHARS = 12000;
const DOCS_MAX_READ_CHARS = 60000;
const DOCS_EXTENSIONS = new Set(['.md', '.mdx', '.markdown', '.txt', '.ipynb', '.docx', '.xlsx']);
const DOCS_EXCLUDED_DIRS = new Set([
  '.git',
  '.hg',
  '.svn',
  'node_modules',
  'dist',
  'build',
  'output',
  '.cache'
]);

const indexCache = new Map();

function nowIso() {
  return new Date().toISOString();
}

function docsFolderConfigPath(dataRoot) {
  const home = ensureAgenticHome(dataRoot).root;
  return assertInsideAgenticHome(dataRoot, path.join(home, DOCS_CONFIG_FILE));
}

function normalizeSlash(value) {
  return String(value || '').replaceAll('\\', '/');
}

function compactWhitespace(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function readJsonFile(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonFile(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(value || {}, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function cacheKey(dataRoot) {
  return path.resolve(String(dataRoot || ''));
}

function invalidateAgenticDocsFolderCache(dataRoot) {
  if (dataRoot) indexCache.delete(cacheKey(dataRoot));
  else indexCache.clear();
}

function configuredRootFromFile(dataRoot) {
  const filePath = docsFolderConfigPath(dataRoot);
  const raw = readJsonFile(filePath, {});
  const root = String(raw.root || raw.folderPath || raw.folder_path || '').trim();
  return {
    configured: Boolean(root),
    root: root ? path.resolve(root) : '',
    updatedAt: String(raw.updatedAt || raw.updated_at || ''),
    source: filePath
  };
}

function getAgenticDocsFolder(dataRoot, options: any = {}) {
  const cfg = configuredRootFromFile(dataRoot);
  const exists = cfg.root ? safeIsDirectory(cfg.root) : false;
  let stats = null;
  if (exists && options.includeStats !== false) {
    try {
      stats = scanDocsFolder(cfg.root, { includeContent: false }).stats;
    } catch (err) {
      stats = {
        fileCount: 0,
        skippedCount: 0,
        totalBytes: 0,
        error: err?.message || String(err || 'docs_scan_failed')
      };
    }
  }
  return {
    configured: cfg.configured,
    root: cfg.root,
    exists,
    updatedAt: cfg.updatedAt,
    stats
  };
}

function safeIsDirectory(targetPath) {
  try {
    return fs.statSync(targetPath).isDirectory();
  } catch {
    return false;
  }
}

function setAgenticDocsFolder(dataRoot, folderPath) {
  const root = path.resolve(String(folderPath || '').trim());
  if (!root) throw new Error('agentic_docs_folder_required');
  if (!safeIsDirectory(root)) throw new Error(`agentic_docs_folder_not_found:${root}`);
  writeJsonFile(docsFolderConfigPath(dataRoot), {
    root,
    updatedAt: nowIso()
  });
  invalidateAgenticDocsFolderCache(dataRoot);
  return getAgenticDocsFolder(dataRoot);
}

function clearAgenticDocsFolder(dataRoot) {
  const filePath = docsFolderConfigPath(dataRoot);
  try {
    fs.unlinkSync(filePath);
  } catch {
    // Missing config is already clear.
  }
  invalidateAgenticDocsFolderCache(dataRoot);
  return getAgenticDocsFolder(dataRoot);
}

function relativePathFor(root, absolutePath) {
  const rel = path.relative(root, absolutePath);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return '';
  return normalizeSlash(rel);
}

function resolveDocsFilePath(root, relativePath) {
  const rel = normalizeSlash(relativePath).replace(/^\/+/, '');
  if (!rel || rel.includes('\0') || rel.split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new Error('invalid_docs_path');
  }
  const target = path.resolve(root, rel);
  const safeRel = relativePathFor(root, target);
  if (!safeRel) throw new Error('docs_path_escape');
  return { absolutePath: target, relativePath: safeRel };
}

function docsTitleFor(relativePath, content) {
  const text = String(content || '').replace(/^\uFEFF/, '');
  const heading = text.match(/^#\s+(.+)$/m);
  if (heading) return String(heading[1] || '').trim().slice(0, 200);
  return path.basename(relativePath, path.extname(relativePath)).replace(/[-_]+/g, ' ').trim() || relativePath;
}

function readUtf8File(filePath) {
  return fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
}

function readDocsFileText(filePath) {
  if (isExtractableDocument(filePath)) return extractDocumentText(filePath);
  return readUtf8File(filePath);
}

function scanDocsFolder(root, options: any = {}) {
  const includeContent = options.includeContent !== false;
  const files = [];
  const stats = {
    fileCount: 0,
    skippedCount: 0,
    totalBytes: 0,
    maxFiles: DOCS_MAX_FILES,
    maxFileBytes: DOCS_MAX_FILE_BYTES
  };
  const stack = [root];
  while (stack.length && files.length < DOCS_MAX_FILES) {
    const current = stack.pop();
    let entries = [];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      stats.skippedCount += 1;
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const absolutePath = path.join(current, entry.name);
      if (entry.isSymbolicLink()) {
        stats.skippedCount += 1;
        continue;
      }
      if (entry.isDirectory()) {
        if (!DOCS_EXCLUDED_DIRS.has(entry.name.toLowerCase())) stack.push(absolutePath);
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!DOCS_EXTENSIONS.has(ext)) continue;
      const relativePath = relativePathFor(root, absolutePath);
      if (!relativePath) {
        stats.skippedCount += 1;
        continue;
      }
      let stat;
      try {
        stat = fs.statSync(absolutePath);
      } catch {
        stats.skippedCount += 1;
        continue;
      }
      const bytes = Number(stat.size || 0);
      if (bytes > DOCS_MAX_FILE_BYTES) {
        stats.skippedCount += 1;
        continue;
      }
      let content = '';
      if (includeContent) {
        try {
          content = readDocsFileText(absolutePath);
        } catch {
          stats.skippedCount += 1;
          continue;
        }
      }
      files.push({
        docId: relativePath,
        path: relativePath,
        title: docsTitleFor(relativePath, content),
        content,
        bytes,
        mtimeMs: Number(stat.mtimeMs || 0)
      });
      stats.totalBytes += bytes;
      stats.fileCount = files.length;
    }
  }
  return {
    root,
    files,
    stats,
    scannedAt: Date.now()
  };
}

function loadAgenticDocsIndex(dataRoot, options: any = {}) {
  const cfg = configuredRootFromFile(dataRoot);
  if (!cfg.root) throw new Error('agentic_docs_folder_not_configured');
  if (!safeIsDirectory(cfg.root)) throw new Error(`agentic_docs_folder_not_found:${cfg.root}`);
  const key = cacheKey(dataRoot);
  const cached = indexCache.get(key);
  const ttl = clampInt(options.ttlMs || options.ttl_ms, DOCS_CACHE_TTL_MS, 0, 300000);
  if (
    cached &&
    cached.root === cfg.root &&
    ttl > 0 &&
    Date.now() - Number(cached.scannedAt || 0) <= ttl
  ) {
    return cached;
  }
  const next = scanDocsFolder(cfg.root);
  indexCache.set(key, next);
  return next;
}

function queryTerms(query) {
  const raw = compactWhitespace(query).toLowerCase();
  const terms = raw.split(/\s+/).map((term) => term.trim()).filter(Boolean).slice(0, 12);
  if (raw && !terms.includes(raw)) terms.unshift(raw);
  return [...new Set(terms)];
}

function countOccurrences(haystack, needle) {
  if (!haystack || !needle) return 0;
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index >= 0 && count < 50) {
    count += 1;
    index = haystack.indexOf(needle, index + Math.max(1, needle.length));
  }
  return count;
}

function snippetFor(content, terms, maxChars = 520) {
  const text = String(content || '');
  const lower = text.toLowerCase();
  let index = -1;
  for (const term of terms) {
    index = lower.indexOf(term);
    if (index >= 0) break;
  }
  if (index < 0) index = 0;
  const start = Math.max(0, index - 160);
  const end = Math.min(text.length, start + maxChars);
  const prefix = start > 0 ? '...' : '';
  const suffix = end < text.length ? '...' : '';
  return `${prefix}${compactWhitespace(text.slice(start, end))}${suffix}`;
}

function searchAgenticDocs(dataRoot, input: any = {}) {
  const query = String(input.query || '').trim();
  if (!query) throw new Error('query_required');
  const limit = clampInt(input.limit || input.topK || input.top_k, 8, 1, 50);
  const index = loadAgenticDocsIndex(dataRoot);
  const terms = queryTerms(query);
  const results = [];
  for (const file of index.files) {
    const title = String(file.title || '').toLowerCase();
    const relPath = String(file.path || '').toLowerCase();
    const body = String(file.content || '').toLowerCase();
    let score = 0;
    for (const term of terms) {
      score += title.includes(term) ? 12 : 0;
      score += relPath.includes(term) ? 8 : 0;
      score += Math.min(20, countOccurrences(body, term)) * 2;
    }
    if (score <= 0) continue;
    results.push({
      docId: file.docId,
      path: file.path,
      title: file.title,
      score,
      bytes: file.bytes,
      snippet: snippetFor(file.content, terms)
    });
  }
  results.sort((a, b) =>
    Number(b.score || 0) - Number(a.score || 0) ||
    String(a.path || '').localeCompare(String(b.path || ''))
  );
  return {
    query,
    root: index.root,
    total: results.length,
    results: results.slice(0, limit)
  };
}

function listAgenticDocsFiles(dataRoot, input: any = {}) {
  const limit = clampInt(input.limit, 50, 1, 500);
  const index = loadAgenticDocsIndex(dataRoot);
  return {
    root: index.root,
    stats: index.stats,
    files: index.files.slice(0, limit).map((file) => ({
      docId: file.docId,
      path: file.path,
      title: file.title,
      bytes: file.bytes
    }))
  };
}

function readAgenticDocsFile(dataRoot, input: any = {}) {
  const index = loadAgenticDocsIndex(dataRoot);
  const rel = String(input.path || input.docId || input.doc_id || '').trim();
  if (!rel) throw new Error('docs_path_required');
  const resolved = resolveDocsFilePath(index.root, rel);
  const file = index.files.find((row) => row.path === resolved.relativePath);
  if (!file) throw new Error(`docs_file_not_found:${resolved.relativePath}`);
  const offset = clampInt(input.offset, 0, 0, Math.max(0, file.content.length));
  const limit = clampInt(input.limit, DOCS_DEFAULT_READ_CHARS, 1000, DOCS_MAX_READ_CHARS);
  const end = Math.min(file.content.length, offset + limit);
  return {
    doc: {
      docId: file.docId,
      path: file.path,
      title: file.title,
      bytes: file.bytes,
      content: file.content.slice(offset, end)
    },
    offset,
    nextOffset: end < file.content.length ? end : null,
    truncated: end < file.content.length,
    totalChars: file.content.length
  };
}

function hasAgenticDocsFolder(dataRoot) {
  const cfg = configuredRootFromFile(dataRoot);
  return Boolean(cfg.root && safeIsDirectory(cfg.root));
}

module.exports = {
  clearAgenticDocsFolder,
  getAgenticDocsFolder,
  hasAgenticDocsFolder,
  invalidateAgenticDocsFolderCache,
  listAgenticDocsFiles,
  loadAgenticDocsIndex,
  readAgenticDocsFile,
  searchAgenticDocs,
  setAgenticDocsFolder
};
