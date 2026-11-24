const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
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
  searchWikiLanceHybrid,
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
const { appDbPath, getAppDb, registerAppDbInitializer } = require('./sqliteDb');
const { tokenizeForSearch, countTokenMatches } = require('./textNormalization');
const { kbZipError, readZipArchive, writeZipArchive } = require('./wiki/kbZipCodec');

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
  embeddingModel: 'dragonkue/multilingual-e5-small-ko-v2',
  embeddingDimensions: 384,
  embeddingDevice: 'auto',
  embeddingDtype: 'q8',
  embeddingBatchMode: 'auto',
  embeddingBatchSize: 16,
  embeddingMaxBatchSize: 32,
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
const KB_ZIP_SCHEMA_VERSION = 2;
const WIKI_LIST_DOCS_DEFAULT_LIMIT = 500;
const WIKI_LIST_DOCS_LIMIT_MAX = 100000;
const WIKI_LIST_DOCS_METADATA_COLUMN_NAMES = [
  'doc_pk',
  'id',
  'layer',
  'type',
  'path',
  'category',
  'sort_order',
  'title',
  'source_uri',
  'mime_type',
  'output_format',
  'summary',
  'tags_json',
  'tags_text',
  'status',
  'management_mode',
  'freshness_status',
  'immutable',
  'content_hash',
  'source_revision',
  'revision',
  'created_at',
  'updated_at'
];
const WIKI_LIST_DOCS_METADATA_COLUMNS = WIKI_LIST_DOCS_METADATA_COLUMN_NAMES.join(', ');
const WIKI_LIST_DOCS_METADATA_SELECT = WIKI_LIST_DOCS_METADATA_COLUMN_NAMES.map((column) => `d.${column}`).join(', ');

const MATERIALIZE_MIN_TIMEOUT_MS = 60000;
const MATERIALIZE_DEFAULT_MAX_WIKI_PAGE_CHARS = 200000;
const MATERIALIZE_COVERAGE_VERSION = 1;
const MATERIALIZE_MAX_OUTPUT_TOKENS = 8192;
const MATERIALIZE_MAX_CONTINUATIONS = 4;
const MATERIALIZE_PLAN_MAX_PROMPT_BYTES = 192 * 1024;
const WIKI_MANAGEMENT_MODES = Object.freeze(['llm_managed', 'human_curated', 'hybrid']);
const WIKI_MANAGEMENT_MODE_SET = new Set(WIKI_MANAGEMENT_MODES);
const SYSTEM_PAGE_PATHS = new Set(['schema.md', 'index.md', 'log.md']);
const SYSTEM_GENERATED_PAGE_PATHS = new Set(['index.md', 'log.md']);
const DEFAULT_WIKI_SCHEMA_RULES = Object.freeze({
  allowedTypes: ['source_summary', 'concept', 'entity', 'synthesis', 'query'],
  allowedCategories: ['sources', 'source_summary', 'concepts', 'concept', 'entities', 'entity', 'syntheses', 'synthesis', 'queries', 'query'],
  allowedManagementModes: WIKI_MANAGEMENT_MODES,
  requiredFields: ['summary', 'category'],
  evidenceRequiredForClaims: true
});
function isoNow() {
  return new Date().toISOString();
}

function randomId(prefix) {
  return `${prefix}_${crypto.randomUUID()}`;
}

function sha256(text) {
  return crypto.createHash('sha256').update(String(text || '')).digest('hex');
}

function asObject(value): any {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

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

function wikiAssetsDir(dataRoot) {
  return path.join(String(dataRoot || ''), 'wiki_assets');
}

function openWikiDb(dataRoot, config: any = {}) {
  fs.mkdirSync(String(dataRoot || ''), { recursive: true });
  fs.mkdirSync(wikiAssetsDir(dataRoot), { recursive: true });
  return getAppDb(dataRoot, config);
}

const wikiInitResults = new Map();

function wikiInitKey(dataRoot, config: any = {}) {
  const cfg = normalizeConfig(config);
  return `${path.resolve(wikiDbPath(dataRoot, cfg))}::file`;
}

function normalizeBodyText(markdown) {
  return String(markdown || '')
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/```[^\n]*\n?/g, '').replace(/```/g, ''))
    .replace(/!\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2 $1')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '$1 $2')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 $2')
    .replace(/[#>*_`~]+/g, ' ')
    .replace(/(^|\s)-+(?=\s)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanMarkdownHeadingTitle(value) {
  return String(value || '').replace(/[ \t]+#+[ \t]*$/, '').trim();
}

function titleFromMarkdown(markdown, fallback = 'Untitled') {
  const lines = String(markdown || '').replace(/^\uFEFF/, '').split(/\r?\n/);
  let fenceChar = '';
  let fenceLength = 0;
  for (const rawLine of lines) {
    const line = String(rawLine || '');
    const fence = line.match(/^[ \t]{0,3}(`{3,}|~{3,})/);
    if (fence) {
      const marker = fence[1];
      if (!fenceChar) {
        fenceChar = marker[0];
        fenceLength = marker.length;
        continue;
      }
      if (marker[0] === fenceChar && marker.length >= fenceLength) {
        fenceChar = '';
        fenceLength = 0;
        continue;
      }
    }
    if (fenceChar) continue;
    const heading = line.match(/^[ \t]{0,3}#(?!#)[ \t]+(.+)$/);
    if (!heading) continue;
    const title = cleanMarkdownHeadingTitle(heading[1]);
    if (title) return title;
  }
  return String(fallback || 'Untitled').trim() || 'Untitled';
}

function slugify(value, fallback = 'untitled') {
  const text = String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .replace(/[^a-z0-9가-힣]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96);
  return text || fallback;
}

function normalizePath(value, title, layer = 'wiki', type = 'concept') {
  const raw = String(value || '').trim().replaceAll('\\', '/').replace(/^\/+/, '');
  if (raw) return assertSafeWikiPath(raw.endsWith('.md') ? raw : `${raw}.md`);
  const slug = slugify(title || type || 'page');
  if (layer === 'raw') return assertSafeWikiPath(`raw/${slug}.md`);
  if (type === 'source_summary') return assertSafeWikiPath(`wiki/sources/${slug}.md`);
  if (type === 'entity') return assertSafeWikiPath(`wiki/entities/${slug}.md`);
  if (type === 'synthesis') return assertSafeWikiPath(`wiki/syntheses/${slug}.md`);
  if (type === 'comparison') return assertSafeWikiPath(`wiki/comparisons/${slug}.md`);
  if (type === 'query') return assertSafeWikiPath(`wiki/queries/${slug}.md`);
  if (type === 'output') return assertSafeWikiPath(`wiki/outputs/${slug}.md`);
  if (type === 'schema') return assertSafeWikiPath('schema.md');
  if (type === 'log') return assertSafeWikiPath('log.md');
  return assertSafeWikiPath(`wiki/concepts/${slug}.md`);
}

function assertSafeWikiPath(value) {
  const docPath = String(value || '').trim().replaceAll('\\', '/');
  if (!docPath) throw new Error('invalid_wiki_path:empty');
  if (!docPath.endsWith('.md')) throw new Error(`invalid_wiki_path:not_markdown:${docPath}`);
  if (docPath.startsWith('/') || /^[A-Za-z]:/.test(docPath) || docPath.includes('\0')) {
    throw new Error(`invalid_wiki_path:absolute:${docPath}`);
  }
  const parts = docPath.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..')) {
    throw new Error(`invalid_wiki_path:unsafe_segment:${docPath}`);
  }
  if (path.posix.normalize(docPath) !== docPath) {
    throw new Error(`invalid_wiki_path:unsafe_normalize:${docPath}`);
  }
  return docPath;
}

function normalizeFolderPath(value, layer = 'wiki') {
  const clean = String(value || '').trim().replaceAll('\\', '/').replace(/^\/+|\/+$/g, '');
  if (!clean) throw new Error('invalid_wiki_folder_path:empty');
  if (clean.endsWith('.md')) throw new Error(`invalid_wiki_folder_path:document:${clean}`);
  const prefixed = clean === 'raw' || clean === 'wiki' || clean.startsWith('raw/') || clean.startsWith('wiki/')
    ? clean
    : `${String(layer || 'wiki') === 'raw' ? 'raw' : 'wiki'}/${clean}`;
  assertSafeWikiPath(`${prefixed}/__folder__.md`);
  return prefixed;
}

function escapeSqlLike(value) {
  return String(value || '').replace(/[!%_]/g, (match) => `!${match}`);
}

function folderNameFromPath(folderPath) {
  const parts = String(folderPath || '').split('/').filter(Boolean);
  return parts[parts.length - 1] || folderPath;
}

function folderLayerFromPath(folderPath) {
  const first = String(folderPath || '').split('/').filter(Boolean)[0] || '';
  return first === 'raw' ? 'raw' : 'wiki';
}

function managementModeForLayer(layer, value, options: any = {}) {
  const normalizedLayer = String(layer || 'wiki').trim();
  const supplied = value != null && String(value).trim() !== '';
  const requested = supplied ? String(value).trim() : '';
  const fixed = normalizedLayer === 'raw'
    ? 'source'
    : normalizedLayer === 'system' || normalizedLayer === 'schema'
      ? 'system'
      : '';
  if (fixed) {
    if (supplied && requested !== fixed && options.allowLegacy !== true) {
      throw new Error(`wiki_management_mode_fixed:${normalizedLayer}:${fixed}`);
    }
    return fixed;
  }
  const mode = requested || 'hybrid';
  if (!WIKI_MANAGEMENT_MODE_SET.has(mode)) {
    throw new Error(`invalid_wiki_management_mode:${mode}`);
  }
  return mode;
}

function fileNameFromWikiPath(pathValue, fallback = 'page.md') {
  const parts = String(pathValue || '').split('/').filter(Boolean);
  const fileName = parts[parts.length - 1] || String(fallback || 'page.md');
  return fileName.endsWith('.md') ? fileName : `${fileName}.md`;
}

function normalizeTreeParentPath(value, layer = 'wiki') {
  const layerValue = String(layer || 'wiki') === 'raw' ? 'raw' : 'wiki';
  const clean = String(value || layerValue).trim().replaceAll('\\', '/').replace(/^\/+|\/+$/g, '');
  if (!clean || clean === layerValue) return layerValue;
  const prefixed = clean.startsWith('raw/') || clean.startsWith('wiki/')
    ? clean
    : `${layerValue}/${clean}`;
  if (folderLayerFromPath(prefixed) !== layerValue) throw new Error(`invalid_wiki_tree_layer:${prefixed}`);
  assertSafeWikiPath(`${prefixed}/__folder__.md`);
  return prefixed;
}

function pathPrefixEnd(prefix) {
  const parts = Array.from(String(prefix || ''));
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const code = parts[index].codePointAt(0) || 0;
    if (code < 0x10ffff) {
      return `${parts.slice(0, index).join('')}${String.fromCodePoint(code + 1)}`;
    }
  }
  return `${prefix}\u{10ffff}`;
}

function splitTags(input) {
  if (Array.isArray(input)) return input.map((v) => String(v || '').trim()).filter(Boolean);
  if (typeof input === 'string') {
    return input.split(/[,\n]/).map((v) => v.trim()).filter(Boolean);
  }
  return [];
}

function uniqueTags(input, maxItems = 12) {
  const seen = new Set();
  const out = [];
  for (const tag of splitTags(input)) {
    const clean = String(tag || '').replace(/^#+/, '').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean.slice(0, 128));
    if (out.length >= maxItems) break;
  }
  return out;
}

function parseJsonArrayText(text) {
  try {
    const parsed = JSON.parse(String(text || '[]'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function tagsFromRow(row) {
  const parsed = parseJsonArrayText(row?.tags_json);
  return uniqueTags(parsed.length ? parsed : row?.tags_text || row?.tags || []);
}

function extractLinks(markdown) {
  const rows = [];
  const wikiRe = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;
  let match;
  while ((match = wikiRe.exec(String(markdown || '')))) {
    const targetPath = String(match[1] || '').trim();
    if (!targetPath) continue;
    rows.push({
      target_path: targetPath,
      link_text: String(match[2] || targetPath).trim(),
      link_type: 'link'
    });
  }
  return rows;
}

function extractAssets(markdown) {
  const rows = [];
  const obsidianRe = /!\[\[([^\]]+)\]\]/g;
  const mdRe = /!\[[^\]]*\]\(([^)]+)\)/g;
  let match;
  while ((match = obsidianRe.exec(String(markdown || '')))) {
    const assetPath = String(match[1] || '').trim();
    if (assetPath) rows.push(assetPath);
  }
  while ((match = mdRe.exec(String(markdown || '')))) {
    const assetPath = String(match[1] || '').trim();
    if (assetPath) rows.push(assetPath);
  }
  return Array.from(new Set(rows));
}

function guessAssetMimeType(assetPath) {
  const cleanPath = String(assetPath || '').split(/[?#]/)[0].toLowerCase();
  if (cleanPath.endsWith('.png')) return 'image/png';
  if (cleanPath.endsWith('.jpg') || cleanPath.endsWith('.jpeg')) return 'image/jpeg';
  if (cleanPath.endsWith('.gif')) return 'image/gif';
  if (cleanPath.endsWith('.webp')) return 'image/webp';
  if (cleanPath.endsWith('.svg')) return 'image/svg+xml';
  if (cleanPath.endsWith('.pdf')) return 'application/pdf';
  if (cleanPath.endsWith('.md') || cleanPath.endsWith('.markdown')) return 'text/markdown';
  if (cleanPath.endsWith('.txt')) return 'text/plain';
  return 'application/octet-stream';
}

function assetRoleForMime(mimeType) {
  return String(mimeType || '').startsWith('image/') ? 'image' : 'attachment';
}

function extractClaims(markdown) {
  const rows = [];
  const re = /\[claim:([A-Za-z0-9_.:-]+)\]\s*([^\n]+)/g;
  let match;
  while ((match = re.exec(String(markdown || '')))) {
    const claimId = String(match[1] || '').trim();
    const claimText = String(match[2] || '').replace(/^[-*]\s*/, '').trim();
    if (!claimId || !claimText) continue;
    rows.push({
      claim_id: claimId,
      claim_text: claimText,
      claim_type: 'assertion',
      confidence: 1,
      status: claimText.toLowerCase().includes('unsupported') ? 'unsupported' : 'active'
    });
  }
  return rows;
}

function parseEvidenceLine(line) {
  const sourceMatch = String(line || '').match(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/);
  const claimMatch = String(line || '').match(/(?:supports|refutes|for)\s+([A-Za-z0-9_.:-]+)/i);
  const locatorMatch = String(line || '').match(/locator=["']([^"']+)["']/i);
  const offsetMatch = String(line || '').match(/quote_offset=([-0-9]+)/i);
  const lengthMatch = String(line || '').match(/quote_length=([0-9]+)/i);
  return {
    claim_id: claimMatch ? claimMatch[1] : '',
    source_path: sourceMatch ? sourceMatch[1] : '',
    locator: locatorMatch ? locatorMatch[1] : '',
    quote_offset: offsetMatch ? Number(offsetMatch[1]) : -1,
    quote_length: lengthMatch ? Number(lengthMatch[1]) : 0
  };
}

function extractEvidence(markdown) {
  const rows = [];
  const re = /\[evidence:([A-Za-z0-9_.:-]+)\]([^\n]+)/g;
  let match;
  while ((match = re.exec(String(markdown || '')))) {
    const evidenceId = String(match[1] || '').trim();
    const parsed = parseEvidenceLine(match[2] || '');
    if (!evidenceId) continue;
    rows.push({
      claim_id: parsed.claim_id || '',
      evidence_id: evidenceId,
      source_path: parsed.source_path,
      source_revision: 1,
      source_hash: '',
      usage_type: 'evidence',
      citation_label: '',
      locator: parsed.locator,
      quote_offset: Number.isFinite(parsed.quote_offset) ? parsed.quote_offset : -1,
      quote_length: Number.isFinite(parsed.quote_length) ? parsed.quote_length : 0,
      evidence_quote: '',
      confidence: 1
    });
  }
  return rows;
}

function buildDocInput(input: any = {}) {
  const title = String(input.title || titleFromMarkdown(input.body_markdown || input.bodyMarkdown, '') || 'Untitled').trim();
  const layer = String(input.layer || 'wiki').trim();
  const type = String(input.type || (layer === 'raw' ? 'source' : 'concept')).trim();
  const bodyMarkdown = String(input.body_markdown || input.bodyMarkdown || '');
  const bodyText = String(input.body_text || input.bodyText || normalizeBodyText(bodyMarkdown));
  const tags = splitTags(input.tags || input.tags_json || input.tagsText);
  const pathValue = normalizePath(input.path, title, layer, type);
  const category = String(input.category || input.category_text || input.categoryText || (layer === 'wiki' ? type : '')).trim();
  const sortOrder = Number(input.sort_order ?? input.sortOrder ?? 0);
  const managementModeInput = Object.prototype.hasOwnProperty.call(input, 'management_mode')
    ? input.management_mode
    : input.managementMode;
  const managementMode = managementModeForLayer(layer, managementModeInput);
  return {
    id: String(input.id || randomId('doc')),
    layer,
    type,
    path: pathValue,
    category,
    sort_order: Number.isFinite(sortOrder) ? Math.max(0, Math.floor(sortOrder)) : 0,
    title,
    source_uri: String(input.source_uri || input.sourceUri || ''),
    mime_type: String(input.mime_type || input.mimeType || 'text/markdown'),
    output_format: String(input.output_format || input.outputFormat || 'markdown'),
    body_markdown: bodyMarkdown,
    body_text: bodyText,
    summary: String(input.summary || '').trim(),
    tags_json: JSON.stringify(tags),
    tags_text: tags.join(' '),
    status: String(input.status || 'active'),
    management_mode: managementMode,
    freshness_status: String(input.freshness_status || input.freshnessStatus || 'current'),
    immutable: Number(input.immutable || 0) ? 1 : 0,
    content_hash: sha256(bodyMarkdown),
    source_revision: Math.max(1, Number(input.source_revision || input.sourceRevision || 1) || 1),
    revision: Math.max(1, Number(input.revision || 1) || 1)
  };
}

function createSchemaSql() {
  return `
CREATE TABLE IF NOT EXISTS wiki_docs (
  doc_pk INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  layer TEXT NOT NULL,
  type TEXT NOT NULL,
  path TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL,
  source_uri TEXT NOT NULL DEFAULT '',
  mime_type TEXT NOT NULL DEFAULT 'text/markdown',
  output_format TEXT NOT NULL DEFAULT 'markdown',
  body_markdown TEXT NOT NULL,
  body_text TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  tags_text TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  management_mode TEXT NOT NULL DEFAULT 'hybrid',
  freshness_status TEXT NOT NULL DEFAULT 'current',
  immutable INTEGER NOT NULL DEFAULT 0,
  content_hash TEXT NOT NULL,
  source_revision INTEGER NOT NULL DEFAULT 1,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS wiki_doc_reviews (
  doc_id TEXT PRIMARY KEY REFERENCES wiki_docs(id) ON DELETE CASCADE,
  last_reviewed_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS wiki_links (
  id TEXT PRIMARY KEY,
  from_doc_id TEXT NOT NULL,
  to_doc_id TEXT,
  target_path TEXT NOT NULL,
  link_text TEXT NOT NULL DEFAULT '',
  link_type TEXT NOT NULL DEFAULT 'link',
  confidence REAL NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS wiki_claims (
  id TEXT PRIMARY KEY,
  doc_id TEXT NOT NULL,
  claim_id TEXT NOT NULL,
  claim_text TEXT NOT NULL,
  claim_type TEXT NOT NULL DEFAULT 'assertion',
  confidence REAL NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(doc_id, claim_id)
);
CREATE TABLE IF NOT EXISTS wiki_evidence (
  id TEXT PRIMARY KEY,
  doc_id TEXT NOT NULL,
  claim_id TEXT NOT NULL,
  evidence_id TEXT NOT NULL,
  source_doc_id TEXT NOT NULL DEFAULT '',
  source_path TEXT NOT NULL,
  source_revision INTEGER NOT NULL DEFAULT 1,
  source_hash TEXT NOT NULL,
  usage_type TEXT NOT NULL DEFAULT 'evidence',
  citation_label TEXT NOT NULL DEFAULT '',
  locator TEXT NOT NULL DEFAULT '',
  quote_offset INTEGER NOT NULL DEFAULT -1,
  quote_length INTEGER NOT NULL DEFAULT 0,
  evidence_quote TEXT NOT NULL DEFAULT '',
  confidence REAL NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(doc_id, claim_id, evidence_id)
);
CREATE TABLE IF NOT EXISTS wiki_source_links (
  id TEXT PRIMARY KEY,
  raw_doc_id TEXT NOT NULL DEFAULT '',
  raw_path TEXT NOT NULL,
  raw_revision INTEGER NOT NULL DEFAULT 1,
  raw_hash TEXT NOT NULL DEFAULT '',
  wiki_doc_id TEXT NOT NULL,
  wiki_path TEXT NOT NULL,
  link_type TEXT NOT NULL DEFAULT 'source',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(raw_path, wiki_doc_id)
);
CREATE TABLE IF NOT EXISTS wiki_assets (
  id TEXT PRIMARY KEY,
  owner_doc_id TEXT NOT NULL DEFAULT '',
  path TEXT NOT NULL,
  source_uri TEXT NOT NULL DEFAULT '',
  mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  role TEXT NOT NULL DEFAULT 'attachment',
  byte_size INTEGER NOT NULL DEFAULT 0,
  content_hash TEXT NOT NULL DEFAULT '',
  local_path TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(owner_doc_id, path)
);
CREATE TABLE IF NOT EXISTS wiki_folders (
  id TEXT PRIMARY KEY,
  layer TEXT NOT NULL,
  path TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS wiki_events (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  doc_id TEXT,
  message TEXT NOT NULL,
  meta_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS wiki_change_sets (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft',
  source_raw_doc_id TEXT NOT NULL DEFAULT '',
  source_path TEXT NOT NULL DEFAULT '',
  source_revision INTEGER NOT NULL DEFAULT 0,
  source_hash TEXT NOT NULL DEFAULT '',
  provider TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  instruction TEXT NOT NULL DEFAULT '',
  coverage_json TEXT NOT NULL DEFAULT '{}',
  review_note TEXT NOT NULL DEFAULT '',
  rejection_reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  applied_at TEXT NOT NULL DEFAULT '',
  rejected_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS wiki_change_set_items (
  id TEXT PRIMARY KEY,
  change_set_id TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  target_doc_id TEXT NOT NULL DEFAULT '',
  target_path TEXT NOT NULL,
  change_type TEXT NOT NULL DEFAULT 'update',
  base_content_hash TEXT NOT NULL DEFAULT '',
  base_revision INTEGER NOT NULL DEFAULT 0,
  base_snapshot_json TEXT NOT NULL DEFAULT '{}',
  title TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  summary TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  body_markdown TEXT NOT NULL DEFAULT '',
  claims_json TEXT NOT NULL DEFAULT '[]',
  evidence_json TEXT NOT NULL DEFAULT '[]',
  source_links_json TEXT NOT NULL DEFAULT '[]',
  management_mode TEXT NOT NULL DEFAULT 'hybrid',
  status TEXT NOT NULL DEFAULT 'pending',
  error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS wiki_lint_findings (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  code TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'warning',
  doc_id TEXT NOT NULL DEFAULT '',
  path TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL,
  meta_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL,
  resolved_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS wiki_search_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  schema_version INTEGER NOT NULL DEFAULT 2,
  active_generation INTEGER NOT NULL DEFAULT 0,
  building_generation INTEGER NOT NULL DEFAULT 0,
  requires_full_rebuild INTEGER NOT NULL DEFAULT 1,
  reason TEXT NOT NULL DEFAULT 'initial_v2_build',
  active_manifest_json TEXT NOT NULL DEFAULT '{}',
  last_verified_at TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS wiki_search_doc_state (
  doc_id TEXT PRIMARY KEY,
  target_revision INTEGER NOT NULL DEFAULT 0,
  target_hash TEXT NOT NULL DEFAULT '',
  target_generation INTEGER NOT NULL DEFAULT 0,
  lexical_status TEXT NOT NULL DEFAULT 'pending',
  vector_status TEXT NOT NULL DEFAULT 'pending',
  graph_status TEXT NOT NULL DEFAULT 'pending',
  head_status TEXT NOT NULL DEFAULT 'pending',
  indexed_revision INTEGER NOT NULL DEFAULT 0,
  indexed_hash TEXT NOT NULL DEFAULT '',
  last_error TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS wiki_search_rebuild_checkpoint (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  generation INTEGER NOT NULL,
  fingerprint TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'building',
  execution_mode TEXT NOT NULL DEFAULT 'balanced',
  last_doc_pk INTEGER NOT NULL DEFAULT 0,
  total_docs INTEGER NOT NULL DEFAULT 0,
  processed_docs INTEGER NOT NULL DEFAULT 0,
  stats_json TEXT NOT NULL DEFAULT '{}',
  started_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS search_index_sync_queue (
  id TEXT PRIMARY KEY,
  doc_id TEXT NOT NULL UNIQUE,
  op TEXT NOT NULL,
  target_revision INTEGER NOT NULL DEFAULT 0,
  target_content_hash TEXT NOT NULL DEFAULT '',
  target_path TEXT NOT NULL DEFAULT '',
  target_layer TEXT NOT NULL DEFAULT '',
  required_mask INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_wiki_docs_layer_type ON wiki_docs(layer, type);
CREATE INDEX IF NOT EXISTS idx_wiki_docs_path ON wiki_docs(path);
CREATE INDEX IF NOT EXISTS idx_wiki_docs_tree ON wiki_docs(layer, status, path);
CREATE INDEX IF NOT EXISTS idx_wiki_links_from ON wiki_links(from_doc_id);
CREATE INDEX IF NOT EXISTS idx_wiki_links_to ON wiki_links(to_doc_id);
CREATE INDEX IF NOT EXISTS idx_wiki_links_target ON wiki_links(target_path);
CREATE INDEX IF NOT EXISTS idx_wiki_evidence_source ON wiki_evidence(source_path, source_revision);
CREATE INDEX IF NOT EXISTS idx_wiki_source_links_raw ON wiki_source_links(raw_path);
CREATE INDEX IF NOT EXISTS idx_wiki_source_links_wiki ON wiki_source_links(wiki_doc_id);
CREATE INDEX IF NOT EXISTS idx_wiki_folders_layer_path ON wiki_folders(layer, path);
CREATE INDEX IF NOT EXISTS idx_wiki_change_sets_status ON wiki_change_sets(status, updated_at);
CREATE INDEX IF NOT EXISTS idx_wiki_change_set_items_set ON wiki_change_set_items(change_set_id, position);
CREATE INDEX IF NOT EXISTS idx_wiki_lint_findings_run ON wiki_lint_findings(run_id, code, path);
CREATE INDEX IF NOT EXISTS idx_wiki_assets_path ON wiki_assets(path);
CREATE INDEX IF NOT EXISTS idx_wiki_assets_owner ON wiki_assets(owner_doc_id);
CREATE INDEX IF NOT EXISTS idx_wiki_docs_sidebar ON wiki_docs(layer, category, sort_order, path);
CREATE INDEX IF NOT EXISTS idx_wiki_search_doc_state_status
  ON wiki_search_doc_state(lexical_status, vector_status, graph_status, head_status);
CREATE INDEX IF NOT EXISTS idx_search_index_sync_queue_ready
  ON search_index_sync_queue(created_at, id);
`;
}

function initSchema(db, _options: any = {}) {
  db.exec(createSchemaSql());
  db.prepare(
    `INSERT OR IGNORE INTO wiki_search_state(
       id, schema_version, active_generation, building_generation,
       requires_full_rebuild, reason, active_manifest_json, last_verified_at, updated_at
     ) VALUES (1, ?, 0, 0, 1, 'initial_v2_build', '{}', '', ?)`
  ).run(WIKI_SEARCH_SCHEMA_VERSION, isoNow());
}

function initWikiSchema(db, options: any = {}) {
  initSchema(db, options);
}

registerAppDbInitializer('wiki', initWikiSchema);

// Reuse the fixed SQL in synchronous document writes. Bulk imports otherwise
// compile the same statements tens of thousands of times per connection.
const wikiWriteStatements = new WeakMap<object, Map<string, any>>();

function prepareWikiWriteStatement(db, sql) {
  let statements = wikiWriteStatements.get(db);
  if (!statements) {
    statements = new Map();
    wikiWriteStatements.set(db, statements);
  }
  let statement = statements.get(sql);
  if (!statement) {
    statement = db.prepare(sql);
    statements.set(sql, statement);
  }
  return statement;
}

function getDocByPath(db, docPath) {
  return prepareWikiWriteStatement(db, 'SELECT * FROM wiki_docs WHERE path = ?').get(docPath);
}

function getDocById(db, id) {
  return prepareWikiWriteStatement(db, 'SELECT * FROM wiki_docs WHERE id = ? OR path = ?').get(id, id);
}

function appendEvent(db, eventType, docId, message, meta: any = {}) {
  const now = isoNow();
  const row = {
    id: randomId('event'),
    event_type: eventType,
    doc_id: docId || '',
    message: String(message || ''),
    meta_json: JSON.stringify(meta || {}),
    created_at: now
  };
  prepareWikiWriteStatement(db,
    `INSERT INTO wiki_events(id, event_type, doc_id, message, meta_json, created_at)
     VALUES (@id, @event_type, @doc_id, @message, @meta_json, @created_at)`
  ).run(row);
  return row;
}

function searchProjectionMask(doc, op = 'upsert') {
  if (op === 'delete' || String(doc?.status || 'active') !== 'active') return 8;
  const layer = String(doc?.layer || 'wiki');
  if (layer === 'wiki') return 15;
  if (layer === 'raw') return 13;
  return 9;
}

function queueSearchIndex(db, docOrId, op = 'upsert', options: any = {}) {
  const doc = docOrId && typeof docOrId === 'object' ? docOrId : null;
  const docId = String(doc?.id || doc?.doc_id || docOrId || '').trim();
  if (!docId) return null;
  const cleanOp = op === 'delete' ? 'delete' : 'upsert';
  const now = isoNow();
  const revision = Math.max(0, Number(options.revision ?? doc?.revision ?? 0));
  const contentHash = String(options.contentHash ?? doc?.content_hash ?? '');
  const docPath = String(options.path ?? doc?.path ?? '');
  const layer = String(options.layer ?? doc?.layer ?? '');
  const requiredMask = Math.max(0, Number(options.requiredMask ?? searchProjectionMask(doc || { layer }, cleanOp)));
  // Graph refreshes of the same target must retain pending lexical/vector work.
  prepareWikiWriteStatement(db,
    `INSERT INTO search_index_sync_queue(
       id, doc_id, op, target_revision, target_content_hash, target_path, target_layer,
       required_mask, attempts, last_error, created_at, updated_at
     ) VALUES (
       @id, @doc_id, @op, @target_revision, @target_content_hash, @target_path, @target_layer,
       @required_mask, 0, '', @created_at, @updated_at
     )
     ON CONFLICT(doc_id) DO UPDATE SET
       id = excluded.id,
       op = excluded.op,
       target_revision = excluded.target_revision,
       target_content_hash = excluded.target_content_hash,
       target_path = excluded.target_path,
       target_layer = excluded.target_layer,
       required_mask = CASE
         WHEN search_index_sync_queue.op = 'upsert' AND excluded.op = 'upsert'
          AND search_index_sync_queue.target_revision = excluded.target_revision
          AND search_index_sync_queue.target_content_hash = excluded.target_content_hash
          AND search_index_sync_queue.target_path = excluded.target_path
         THEN search_index_sync_queue.required_mask | excluded.required_mask
         ELSE excluded.required_mask
       END,
       attempts = 0,
       last_error = '',
       updated_at = excluded.updated_at`
  ).run({
    id: randomId('sisq'),
    doc_id: docId,
    op: cleanOp,
    target_revision: revision,
    target_content_hash: contentHash,
    target_path: docPath,
    target_layer: layer,
    required_mask: requiredMask,
    created_at: now,
    updated_at: now
  });
  prepareWikiWriteStatement(db,
    `INSERT INTO wiki_search_doc_state(
       doc_id, target_revision, target_hash, target_generation,
       lexical_status, vector_status, graph_status, head_status,
       indexed_revision, indexed_hash, last_error, updated_at
     ) VALUES (?, ?, ?, 0, 'pending', 'pending', 'pending', 'pending', 0, '', '', ?)
     ON CONFLICT(doc_id) DO UPDATE SET
       target_revision = excluded.target_revision,
       target_hash = excluded.target_hash,
       lexical_status = 'pending',
       vector_status = 'pending',
       graph_status = 'pending',
       head_status = 'pending',
       last_error = '',
       updated_at = excluded.updated_at`
  ).run(docId, revision, contentHash, now);
  return docId;
}

function queueSearchGraphDependents(db, doc) {
  const docId = String(doc?.id || '').trim();
  const docPath = String(doc?.path || '').trim();
  if (!docId && !docPath) return 0;
  // Index both incoming link keys before reading document metadata. Bulk imports
  // must not scan all documents or load linked document bodies for every page.
  const rows = prepareWikiWriteStatement(db,
    `SELECT d.id, d.path, d.layer, d.revision, d.content_hash
     FROM wiki_docs d
     WHERE d.status = 'active'
       AND d.id IN (
         SELECT from_doc_id FROM wiki_links WHERE to_doc_id = ?
         UNION
         SELECT from_doc_id FROM wiki_links WHERE target_path = ?
       )`
  ).all(docId, docPath);
  for (const row of rows) queueSearchIndex(db, row, 'upsert', { requiredMask: 12 });
  return rows.length;
}

function rebuildLinks(db, doc) {
  prepareWikiWriteStatement(db, 'DELETE FROM wiki_links WHERE from_doc_id = ?').run(doc.id);
  const now = isoNow();
  const insert = prepareWikiWriteStatement(db,
    `INSERT INTO wiki_links(id, from_doc_id, to_doc_id, target_path, link_text, link_type, confidence, created_at)
     VALUES (@id, @from_doc_id, @to_doc_id, @target_path, @link_text, @link_type, @confidence, @created_at)`
  );
  for (const link of extractLinks(doc.body_markdown)) {
    const target = getDocByPath(db, link.target_path);
    insert.run({
      id: randomId('link'),
      from_doc_id: doc.id,
      to_doc_id: target?.id || '',
      target_path: link.target_path,
      link_text: link.link_text,
      link_type: link.link_type,
      confidence: 1,
      created_at: now
    });
  }
}

function sourceInfoForEvidence(db, sourcePath) {
  if (!sourcePath) return null;
  const source = getDocByPath(db, sourcePath);
  if (!source) return null;
  return {
    source_doc_id: source.id,
    source_revision: Number(source.source_revision || 1),
    source_hash: source.content_hash
  };
}

function rebuildClaimsAndEvidence(db, doc, claimsInput, evidenceInput) {
  prepareWikiWriteStatement(db, 'DELETE FROM wiki_claims WHERE doc_id = ?').run(doc.id);
  prepareWikiWriteStatement(db, 'DELETE FROM wiki_evidence WHERE doc_id = ?').run(doc.id);

  const claims = Array.isArray(claimsInput) ? claimsInput : extractClaims(doc.body_markdown);
  const evidence = Array.isArray(evidenceInput) ? evidenceInput : extractEvidence(doc.body_markdown);
  const now = isoNow();
  const insertClaim = prepareWikiWriteStatement(db,
    `INSERT INTO wiki_claims(id, doc_id, claim_id, claim_text, claim_type, confidence, status, created_at, updated_at)
     VALUES (@id, @doc_id, @claim_id, @claim_text, @claim_type, @confidence, @status, @created_at, @updated_at)`
  );
  const seenClaims = new Set();
  for (const claim of claims) {
    const claimId = String(claim.claim_id || claim.claimId || '').trim();
    const claimText = String(claim.claim_text || claim.text || '').trim();
    if (!claimId || !claimText || seenClaims.has(claimId)) continue;
    seenClaims.add(claimId);
    insertClaim.run({
      id: randomId('claim'),
      doc_id: doc.id,
      claim_id: claimId,
      claim_text: claimText,
      claim_type: String(claim.claim_type || claim.type || 'assertion'),
      confidence: Number.isFinite(Number(claim.confidence)) ? Number(claim.confidence) : 1,
      status: String(claim.status || 'active'),
      created_at: now,
      updated_at: now
    });
  }

  const insertEvidence = prepareWikiWriteStatement(db,
    `INSERT INTO wiki_evidence(
      id, doc_id, claim_id, evidence_id, source_doc_id, source_path, source_revision, source_hash,
      usage_type, citation_label, locator, quote_offset, quote_length, evidence_quote, confidence, created_at, updated_at
    ) VALUES (
      @id, @doc_id, @claim_id, @evidence_id, @source_doc_id, @source_path, @source_revision, @source_hash,
      @usage_type, @citation_label, @locator, @quote_offset, @quote_length, @evidence_quote, @confidence, @created_at, @updated_at
    )`
  );
  const seenEvidence = new Set();
  for (const ev of evidence) {
    const claimId = String(ev.claim_id || ev.claimId || '').trim();
    const evidenceId = String(ev.evidence_id || ev.evidenceId || '').trim();
    const sourcePath = String(ev.source_path || ev.sourcePath || '').trim();
    const key = `${claimId}|${evidenceId}`;
    if (!claimId || !evidenceId || seenEvidence.has(key)) continue;
    seenEvidence.add(key);
      const source: any = sourceInfoForEvidence(db, sourcePath) || {};
    insertEvidence.run({
      id: randomId('evid'),
      doc_id: doc.id,
      claim_id: claimId,
      evidence_id: evidenceId,
      source_doc_id: String(ev.source_doc_id || ev.sourceDocId || source.source_doc_id || ''),
      source_path: sourcePath,
      source_revision: Number(ev.source_revision || ev.sourceRevision || source.source_revision || 1),
      source_hash: String(ev.source_hash || ev.sourceHash || source.source_hash || ''),
      usage_type: String(ev.usage_type || ev.usageType || 'evidence'),
      citation_label: String(ev.citation_label || ev.citationLabel || ''),
      locator: String(ev.locator || ''),
      quote_offset: Number.isFinite(Number(ev.quote_offset ?? ev.quoteOffset)) ? Number(ev.quote_offset ?? ev.quoteOffset) : -1,
      quote_length: Number.isFinite(Number(ev.quote_length ?? ev.quoteLength)) ? Number(ev.quote_length ?? ev.quoteLength) : 0,
      evidence_quote: String(ev.evidence_quote || ev.quote || ev.evidenceQuote || ''),
      confidence: Number.isFinite(Number(ev.confidence)) ? Number(ev.confidence) : 1,
      created_at: now,
      updated_at: now
    });
  }
}

function upsertAssets(db, doc) {
  require('./knowledge/assetStore').reconcileDocumentAssets(db, doc);
  const now = isoNow();
  prepareWikiWriteStatement(db, 'DELETE FROM wiki_assets WHERE owner_doc_id = ?').run(doc.id);
  const insert = prepareWikiWriteStatement(db,
    `INSERT INTO wiki_assets(id, owner_doc_id, path, source_uri, mime_type, role, byte_size, content_hash, local_path, created_at, updated_at)
     VALUES (@id, @owner_doc_id, @path, @source_uri, @mime_type, @role, @byte_size, @content_hash, @local_path, @created_at, @updated_at)
     ON CONFLICT(owner_doc_id, path) DO UPDATE SET
       source_uri = excluded.source_uri,
       mime_type = excluded.mime_type,
       role = excluded.role,
       local_path = excluded.local_path,
       updated_at = excluded.updated_at`
  );
  for (const assetPath of extractAssets(doc.body_markdown)) {
    const mimeType = guessAssetMimeType(assetPath);
    insert.run({
      id: randomId('asset'),
      owner_doc_id: doc.id,
      path: assetPath,
      source_uri: assetPath,
      mime_type: mimeType,
      role: assetRoleForMime(mimeType),
      byte_size: 0,
      content_hash: '',
      local_path: assetPath,
      created_at: now,
      updated_at: now
    });
  }
}

function hasSourceLinkInput(input: any = {}) {
  return ['sourcePath', 'source_path', 'rawPath', 'raw_path', 'sourceLinks', 'source_links'].some((key) =>
    Object.prototype.hasOwnProperty.call(input || {}, key)
  );
}

function sourceLinkInput(input: any = {}) {
  const rawPath = String(input.sourcePath || input.source_path || input.rawPath || input.raw_path || '').trim();
  if (!rawPath) return null;
  return {
    raw_path: rawPath,
    raw_revision: Math.max(1, Number(input.sourceRevision || input.source_revision || input.rawRevision || input.raw_revision || 1) || 1),
    raw_hash: String(input.sourceHash || input.source_hash || input.rawHash || input.raw_hash || '').trim(),
    link_type: 'source'
  };
}

function sourceLinkInputs(input: any = {}) {
  const rows = Object.prototype.hasOwnProperty.call(input || {}, 'sourceLinks')
    ? input.sourceLinks
    : Object.prototype.hasOwnProperty.call(input || {}, 'source_links')
      ? input.source_links
      : null;
  const out = [];
  if (Array.isArray(rows)) {
    for (const item of rows) {
      const rawPath = String(item?.raw_path || item?.rawPath || item?.source_path || item?.sourcePath || item?.path || '').trim();
      if (!rawPath) continue;
      out.push({
        raw_path: rawPath,
        raw_revision: Math.max(1, Number(item?.raw_revision || item?.rawRevision || item?.source_revision || item?.sourceRevision || 1) || 1),
        raw_hash: String(item?.raw_hash || item?.rawHash || item?.source_hash || item?.sourceHash || '').trim(),
        link_type: String(item?.link_type || item?.linkType || 'source').trim() || 'source'
      });
    }
  }
  const single = sourceLinkInput(input);
  if (single) out.push(single);
  return out;
}

function rebuildSourceLinks(db, doc, input: any = {}) {
  if (!doc || doc.layer !== 'wiki') return;
  const now = isoNow();
  const existing = prepareWikiWriteStatement(db, 'SELECT * FROM wiki_source_links WHERE wiki_doc_id = ?').all(doc.id);
  const explicit = sourceLinkInputs(input);
  const preserved = hasSourceLinkInput(input)
    ? []
    : existing.filter((row) => row.link_type === 'source');
  const evidenceLinks = prepareWikiWriteStatement(db,
    `SELECT source_path, MAX(source_revision) AS source_revision, MAX(source_hash) AS source_hash
     FROM wiki_evidence
     WHERE doc_id = ? AND source_path != ''
     GROUP BY source_path`
  ).all(doc.id).map((row) => ({
    raw_path: String(row.source_path || '').trim(),
    raw_revision: Math.max(1, Number(row.source_revision || 1) || 1),
    raw_hash: String(row.source_hash || '').trim(),
    link_type: 'evidence'
  }));
  const links = new Map();
  for (const link of [...preserved, ...explicit, ...evidenceLinks].filter(Boolean)) {
    const rawPath = String(link.raw_path || '').trim();
    if (!rawPath) continue;
    const previous = links.get(rawPath);
    links.set(rawPath, {
      raw_path: rawPath,
      raw_revision: Math.max(1, Number(link.raw_revision || 1) || 1),
      raw_hash: String(link.raw_hash || '').trim(),
      link_type: previous?.link_type === 'source' || link.link_type === 'source' ? 'source' : 'evidence'
    });
  }
  prepareWikiWriteStatement(db, 'DELETE FROM wiki_source_links WHERE wiki_doc_id = ?').run(doc.id);
  const insert = prepareWikiWriteStatement(db,
    `INSERT INTO wiki_source_links(
      id, raw_doc_id, raw_path, raw_revision, raw_hash, wiki_doc_id, wiki_path, link_type, created_at, updated_at
    ) VALUES (
      @id, @raw_doc_id, @raw_path, @raw_revision, @raw_hash, @wiki_doc_id, @wiki_path, @link_type, @created_at, @updated_at
    )
    ON CONFLICT(raw_path, wiki_doc_id) DO UPDATE SET
      raw_doc_id = excluded.raw_doc_id,
      raw_revision = excluded.raw_revision,
      raw_hash = excluded.raw_hash,
      wiki_path = excluded.wiki_path,
      link_type = excluded.link_type,
      updated_at = excluded.updated_at`
  );
  for (const link of links.values()) {
    const raw = getDocByPath(db, link.raw_path);
    insert.run({
      id: randomId('src'),
      raw_doc_id: raw?.id || '',
      raw_path: link.raw_path,
      raw_revision: Math.max(1, Number(link.raw_revision || raw?.source_revision || 1) || 1),
      raw_hash: link.raw_hash || raw?.content_hash || '',
      wiki_doc_id: doc.id,
      wiki_path: doc.path,
      link_type: link.link_type || 'source',
      created_at: now,
      updated_at: now
    });
  }
}

function hasArrayPatch(input: any = {}, aliases = []) {
  return aliases.some((key) => Object.prototype.hasOwnProperty.call(input || {}, key));
}

function parseStoredJson(value, fallback: any = null) {
  try {
    const parsed = JSON.parse(String(value || ''));
    return parsed == null ? fallback : parsed;
  } catch {
    return fallback;
  }
}

function docRevisionSnapshot(db, doc) {
  const row = getDocById(db, doc?.id || doc);
  if (!row) return {};
  return {
    id: row.id,
    layer: row.layer,
    type: row.type,
    path: row.path,
    category: row.category,
    sortOrder: Number(row.sort_order || 0),
    title: row.title,
    sourceUri: row.source_uri,
    bodyMarkdown: row.body_markdown,
    summary: row.summary,
    tags: tagsFromRow(row),
    status: row.status,
    managementMode: row.management_mode,
    freshnessStatus: row.freshness_status,
    sourceRevision: Number(row.source_revision || 1),
    contentHash: row.content_hash,
    claims: db.prepare('SELECT claim_id, claim_text, claim_type, confidence, status FROM wiki_claims WHERE doc_id = ? ORDER BY claim_id').all(row.id),
    evidence: db.prepare(
      `SELECT claim_id, evidence_id, source_doc_id, source_path, source_revision, source_hash,
              usage_type, citation_label, locator, quote_offset, quote_length, evidence_quote, confidence
       FROM wiki_evidence WHERE doc_id = ? ORDER BY claim_id, evidence_id`
    ).all(row.id),
    sourceLinks: db.prepare(
      `SELECT raw_doc_id, raw_path, raw_revision, raw_hash, link_type
       FROM wiki_source_links WHERE wiki_doc_id = ? ORDER BY raw_path`
    ).all(row.id)
  };
}

function insertDocRow(db, input, options: any = {}) {
  const doc = buildDocInput(input);
  const now = isoNow();
  const row = {
    ...doc,
    created_at: options.createdAt || now,
    updated_at: options.updatedAt || now
  };
  prepareWikiWriteStatement(db,
    `INSERT INTO wiki_docs(
      id, layer, type, path, category, sort_order, title, source_uri, mime_type, output_format, body_markdown, body_text, summary,
      tags_json, tags_text, status, management_mode, freshness_status, immutable, content_hash, source_revision,
      revision, created_at, updated_at
    ) VALUES (
      @id, @layer, @type, @path, @category, @sort_order, @title, @source_uri, @mime_type, @output_format, @body_markdown, @body_text, @summary,
      @tags_json, @tags_text, @status, @management_mode, @freshness_status, @immutable, @content_hash, @source_revision,
      @revision, @created_at, @updated_at
    )`
  ).run(row);
  rebuildLinks(db, row);
  rebuildClaimsAndEvidence(db, row, input.claims || input.wiki_claims, input.evidence || input.wiki_evidence);
  rebuildSourceLinks(db, row, input);
  upsertAssets(db, row);
  queueSearchIndex(db, row, 'upsert');
  queueSearchGraphDependents(db, row);
  appendEvent(db, 'doc_create', row.id, `Created ${row.path}`, { path: row.path, type: row.type });
  return row;
}

function updateDocRow(db, idOrPath, patch, options: any = {}) {
  const existing = getDocById(db, idOrPath);
  if (!existing) throw new Error(`wiki_doc_not_found:${idOrPath}`);
  if (existing.layer === 'raw' && !options.allowRawUpdate) {
    throw new Error(`raw_source_immutable:${existing.path}`);
  }
  if (SYSTEM_GENERATED_PAGE_PATHS.has(existing.path) && options.allowSystemPageMutation !== true) {
    throw new Error(`wiki_system_page_update_blocked:${existing.path}`);
  }
  const bodyMarkdown = Object.prototype.hasOwnProperty.call(patch, 'body_markdown')
    ? String(patch.body_markdown || '')
    : Object.prototype.hasOwnProperty.call(patch, 'bodyMarkdown')
      ? String(patch.bodyMarkdown || '')
      : existing.body_markdown;
  const title = String(patch.title || existing.title || titleFromMarkdown(bodyMarkdown));
  const type = Object.prototype.hasOwnProperty.call(patch, 'type') ? String(patch.type || existing.type || 'concept').trim() : existing.type;
  const category = Object.prototype.hasOwnProperty.call(patch, 'category')
    ? String(patch.category || '').trim()
    : String(existing.category || '');
  const sortOrderRaw = Object.prototype.hasOwnProperty.call(patch, 'sort_order') ? patch.sort_order : patch.sortOrder;
  const sortOrder = Object.prototype.hasOwnProperty.call(patch, 'sort_order') || Object.prototype.hasOwnProperty.call(patch, 'sortOrder')
    ? Number(sortOrderRaw)
    : Number(existing.sort_order || 0);
  const summary = Object.prototype.hasOwnProperty.call(patch, 'summary') ? String(patch.summary || '') : existing.summary;
  const tags = Object.prototype.hasOwnProperty.call(patch, 'tags') ? splitTags(patch.tags) : JSON.parse(existing.tags_json || '[]');
  if (!options.skipWikiSizeValidation) require('./knowledge/wikiStoredSize').validateStoredWikiEdit(db,existing,
    {title,summary,tags,body:bodyMarkdown},options.wikiSizeValidation);
  const sourceUri = Object.prototype.hasOwnProperty.call(patch, 'source_uri')
    ? String(patch.source_uri || '')
    : Object.prototype.hasOwnProperty.call(patch, 'sourceUri')
      ? String(patch.sourceUri || '')
      : existing.source_uri;
  const managementModeInput = Object.prototype.hasOwnProperty.call(patch, 'management_mode')
    ? patch.management_mode
    : Object.prototype.hasOwnProperty.call(patch, 'managementMode')
      ? patch.managementMode
      : existing.management_mode;
  const managementMode = managementModeForLayer(existing.layer, managementModeInput, { allowLegacy: false });
  const freshnessStatus = Object.prototype.hasOwnProperty.call(patch, 'freshness_status')
    ? String(patch.freshness_status || 'current').trim()
    : Object.prototype.hasOwnProperty.call(patch, 'freshnessStatus')
      ? String(patch.freshnessStatus || 'current').trim()
      : String(existing.freshness_status || 'current');
  const sourceRevisionValue = Object.prototype.hasOwnProperty.call(patch, 'source_revision')
    ? patch.source_revision
    : Object.prototype.hasOwnProperty.call(patch, 'sourceRevision')
      ? patch.sourceRevision
      : existing.source_revision;
  const now = isoNow();
  const nextRevision = options.preserveRevision === true
    ? Number(existing.revision || 1)
    : Number(existing.revision || 1) + 1;
  const row = {
    ...existing,
    type,
    category,
    sort_order: Number.isFinite(sortOrder) ? Math.max(0, Math.floor(sortOrder)) : 0,
    title,
    source_uri: sourceUri,
    body_markdown: bodyMarkdown,
    body_text: normalizeBodyText(bodyMarkdown),
    summary,
    tags_json: JSON.stringify(tags),
    tags_text: tags.join(' '),
    status: String(patch.status || existing.status || 'active'),
    management_mode: managementMode,
    freshness_status: freshnessStatus || 'current',
    content_hash: sha256(bodyMarkdown),
    source_revision: Math.max(1, Number(sourceRevisionValue || 1) || 1),
    revision: nextRevision,
    updated_at: now
  };
  prepareWikiWriteStatement(db,
    `UPDATE wiki_docs SET
      type = @type, category = @category, sort_order = @sort_order,
      title = @title, source_uri = @source_uri,
      body_markdown = @body_markdown, body_text = @body_text, summary = @summary,
      tags_json = @tags_json, tags_text = @tags_text, status = @status,
      management_mode = @management_mode, freshness_status = @freshness_status,
      content_hash = @content_hash, source_revision = @source_revision,
      revision = @revision, updated_at = @updated_at
     WHERE id = @id`
  ).run(row);
  rebuildLinks(db, row);
  const claimsExplicit = hasArrayPatch(patch, ['claims', 'wiki_claims']);
  const evidenceExplicit = hasArrayPatch(patch, ['evidence', 'wiki_evidence']);
  const preservedClaims = claimsExplicit
    ? (Object.prototype.hasOwnProperty.call(patch, 'claims') ? patch.claims : patch.wiki_claims)
    : prepareWikiWriteStatement(db, 'SELECT * FROM wiki_claims WHERE doc_id = ? ORDER BY claim_id').all(row.id);
  const preservedEvidence = evidenceExplicit
    ? (Object.prototype.hasOwnProperty.call(patch, 'evidence') ? patch.evidence : patch.wiki_evidence)
    : prepareWikiWriteStatement(db, 'SELECT * FROM wiki_evidence WHERE doc_id = ? ORDER BY claim_id, evidence_id').all(row.id);
  rebuildClaimsAndEvidence(db, row, preservedClaims, preservedEvidence);
  rebuildSourceLinks(db, row, patch);
  upsertAssets(db, row);
  queueSearchIndex(db, row, 'upsert');
  queueSearchGraphDependents(db, existing);
  if (String(existing.path || '') !== String(row.path || '')) queueSearchGraphDependents(db, row);
  appendEvent(db, 'doc_update', row.id, `Updated ${row.path}`, { path: row.path, revision: nextRevision });
  return getDocById(db, row.id);
}

function createDocDeleteStatements(db) {
  return {
    deleteReview: db.prepare('DELETE FROM wiki_doc_reviews WHERE doc_id = ?'),
    deleteLinks: db.prepare('DELETE FROM wiki_links WHERE from_doc_id = ?'),
    clearIncomingLinks: db.prepare("UPDATE wiki_links SET to_doc_id = '' WHERE to_doc_id = ?"),
    clearEvidenceSourceDoc: db.prepare("UPDATE wiki_evidence SET source_doc_id = '' WHERE source_doc_id = ?"),
    clearRawSourceDoc: db.prepare("UPDATE wiki_source_links SET raw_doc_id = '' WHERE raw_doc_id = ?"),
    deleteClaims: db.prepare('DELETE FROM wiki_claims WHERE doc_id = ?'),
    deleteEvidence: db.prepare('DELETE FROM wiki_evidence WHERE doc_id = ?'),
    deleteSourceLinksForWiki: db.prepare('DELETE FROM wiki_source_links WHERE wiki_doc_id = ?'),
    deleteAssets: db.prepare('DELETE FROM wiki_assets WHERE owner_doc_id = ?'),
    deleteDoc: db.prepare('DELETE FROM wiki_docs WHERE id = ?')
  };
}

function deleteDocRow(db, idOrPath, hardDelete = true, options: any = {}) {
  const existing = getDocById(db, idOrPath);
  if (!existing) throw new Error(`wiki_doc_not_found:${idOrPath}`);
  if (SYSTEM_PAGE_PATHS.has(existing.path)) {
    throw new Error(`wiki_system_page_delete_blocked:${existing.path}`);
  }
  if (!hardDelete) {
    return updateDocRow(db, existing.id, { status: 'archived' }, {
      changeSummary: 'archive',
      searchProjectionEnabled: options.searchProjectionEnabled
    });
  }
  queueSearchGraphDependents(db, existing);
  const deleteStatements = options.deleteStatements || createDocDeleteStatements(db);
  deleteStatements.deleteReview.run(existing.id);
  deleteStatements.deleteLinks.run(existing.id);
  deleteStatements.clearIncomingLinks.run(existing.id);
  deleteStatements.clearEvidenceSourceDoc.run(existing.id);
  deleteStatements.clearRawSourceDoc.run(existing.id);
  deleteStatements.deleteClaims.run(existing.id);
  deleteStatements.deleteEvidence.run(existing.id);
  if (existing.layer === 'raw') {
    const staleDocs = db.prepare(
      `SELECT * FROM wiki_docs
       WHERE layer = 'wiki' AND freshness_status != 'conflict'
         AND id IN (SELECT wiki_doc_id FROM wiki_source_links WHERE raw_path = ?)`
    ).all(existing.path);
    const staleAt = isoNow();
    const markStale = db.prepare(
      `UPDATE wiki_docs SET freshness_status = 'needs_refresh', updated_at = ? WHERE id = ?`
    );
    for (const doc of staleDocs) {
      markStale.run(staleAt, doc.id);
      queueSearchIndex(db, { ...doc, freshness_status: 'needs_refresh', updated_at: staleAt }, 'upsert', { requiredMask: 9 });
    }
  } else {
    deleteStatements.deleteSourceLinksForWiki.run(existing.id);
  }
  deleteStatements.deleteAssets.run(existing.id);
  deleteStatements.deleteDoc.run(existing.id);
  queueSearchIndex(db, existing, 'delete');
  appendEvent(db, 'doc_delete', existing.id, `Deleted ${existing.path}`, { path: existing.path });
  return { ok: true, id: existing.id, path: existing.path };
}

function rewriteWikiLinkTarget(markdown, oldPath, newPath) {
  const oldText = String(oldPath || '').trim();
  const nextText = String(newPath || '').trim();
  if (!oldText || !nextText || oldText === nextText) return String(markdown || '');
  return String(markdown || '').replace(/\[\[([^\]|]+)(\|[^\]]+)?\]\]/g, (match, target, labelPart) => {
    if (String(target || '').trim() !== oldText) return match;
    return `[[${nextText}${labelPart || ''}]]`;
  });
}

function rewritePathPrefix(value, oldPrefix, nextPrefix) {
  const text = String(value || '').trim();
  const oldText = String(oldPrefix || '').replace(/\/+$/g, '');
  const nextText = String(nextPrefix || '').replace(/\/+$/g, '');
  if (!text || !oldText || !nextText) return text;
  if (text === oldText) return nextText;
  if (text.startsWith(`${oldText}/`)) return `${nextText}${text.slice(oldText.length)}`;
  return text;
}

function wikiMoveDestination(existing, input) {
  const title = String(input.title || existing.title || '').trim() || existing.title;
  const type = String(input.type || existing.type || (existing.layer === 'raw' ? 'source' : 'concept')).trim() || (existing.layer === 'raw' ? 'source' : 'concept');
  return { title, type, nextPath: normalizePath(input.newPath || input.path || existing.path, title, existing.layer, type) };
}

function backlinkPattern(oldPath) {
  return `%[[${escapeSqlLike(oldPath)}%`;
}

type WikiBacklink = { id: string; title: string; summary: string; tags_json: string; body_markdown: string };

function findWikiBacklinks(db, oldPath): WikiBacklink[] {
  return db.prepare(`SELECT id,title,summary,tags_json,body_markdown FROM wiki_docs
    WHERE status = 'active' AND path NOT IN ('index.md', 'log.md') AND body_markdown LIKE ? ESCAPE '!'`).all(backlinkPattern(oldPath));
}

function backlinkReceiptKey(ref, body) {
  return JSON.stringify([ref.id, ref.title, ref.summary, ref.tags_json, sha256(body)]);
}

function planWikiBacklinkSizes(db, moves, runtime, skipDocId?) {
  if (!runtime || !moves.some(move => move.nextPath !== move.existing.path)) return null;
  const { hasStoredWikiSizes, storedWikiSize, measureStoredWikiEdit } = require('./knowledge/wikiStoredSize');
  if (!hasStoredWikiSizes(db)) return null;
  const staged = new Map<string, WikiBacklink>();
  const titles = new Map<string, string>();
  const needed = new Map<string, { current: WikiBacklink; body: string }>();
  const hasPolicy = new Map<string, boolean>();
  const matches = db.prepare("SELECT ? LIKE ? ESCAPE '!' AS matches");
  for (const { existing, nextPath, title } of moves) {
    titles.set(existing.id, title ?? existing.title);
    if (existing.path === nextPath) continue;
    const pattern = backlinkPattern(existing.path);
    const refs = new Map(findWikiBacklinks(db, existing.path).map(ref => [ref.id, ref]));
    // A previous move in this batch may have changed which links this step matches.
    for (const [id, ref] of staged) {
      if (matches.get(ref.body_markdown, pattern).matches) refs.set(id, ref);
      else refs.delete(id);
    }
    for (const [id, ref] of refs) {
      if (id === skipDocId) continue;
      if (!hasPolicy.has(id)) hasPolicy.set(id, Boolean(storedWikiSize(db, id)));
      if (!hasPolicy.get(id)) continue;
      const body = rewriteWikiLinkTarget(ref.body_markdown, existing.path, nextPath);
      if (body === ref.body_markdown) continue;
      const current = { ...ref, title: titles.get(id) ?? ref.title };
      needed.set(backlinkReceiptKey(current, body), { current, body });
      staged.set(id, { ...current, body_markdown: body });
    }
  }
  if (!needed.size) return null;
  return {
    bodyFor(id) { return staged.get(id)?.body_markdown; },
    async measure() {
      const receipts = new Map();
      for (const [key, { current, body }] of needed) {
        receipts.set(key, await measureStoredWikiEdit(db, current, { bodyMarkdown: body }, runtime));
      }
      return receipts;
    }
  };
}

function moveDocRow(db, idOrPath, input: any = {}, options: any = {}) {
  const existing = getDocById(db, idOrPath);
  if (!existing) throw new Error(`wiki_doc_not_found:${idOrPath}`);
  if (['schema.md', 'index.md', 'log.md'].includes(existing.path)) {
    throw new Error(`wiki_system_page_move_blocked:${existing.path}`);
  }
  const { title, type, nextPath } = wikiMoveDestination(existing, input);
  const category = String(input.category || existing.category || '').trim();
  const sortOrderRaw = Number(input.sort_order ?? input.sortOrder ?? existing.sort_order ?? 0);
  const sortOrder = Number.isFinite(sortOrderRaw) ? Math.max(0, Math.floor(sortOrderRaw)) : 0;
  const duplicate = getDocByPath(db, nextPath);
  if (duplicate && duplicate.id !== existing.id) throw new Error(`wiki_path_exists:${nextPath}`);

  if (title!==existing.title) {
    const {storedWikiItem,validateStoredWikiEdit}=require('./knowledge/wikiStoredSize');
    validateStoredWikiEdit(db,existing,storedWikiItem(existing,{title}),options.wikiSizeValidation);
  }

  const now = isoNow();
  const recordMutation = options.recordMutation !== false;
  const nextRevision = Number(existing.revision || 1);
  const row = {
    ...existing,
    path: nextPath,
    title,
    type,
    category,
    sort_order: sortOrder,
    revision: nextRevision,
    updated_at: now
  };
  db.prepare(
    `UPDATE wiki_docs SET
      path = @path, title = @title, type = @type, category = @category, sort_order = @sort_order,
      revision = @revision, updated_at = @updated_at
     WHERE id = @id`
  ).run(row);

  if (nextPath !== existing.path) {
    db.prepare('UPDATE wiki_links SET target_path = ? WHERE target_path = ?').run(nextPath, existing.path);
    db.prepare('UPDATE wiki_evidence SET source_path = ? WHERE source_path = ?').run(nextPath, existing.path);
    db.prepare('UPDATE wiki_source_links SET raw_path = ? WHERE raw_path = ?').run(nextPath, existing.path);
    db.prepare('UPDATE wiki_source_links SET wiki_path = ? WHERE wiki_doc_id = ?').run(nextPath, existing.id);
    for (const ref of findWikiBacklinks(db, existing.path)) {
      if (ref.id === options.skipBacklinkDocId) continue;
      const rewritten = rewriteWikiLinkTarget(ref.body_markdown, existing.path, nextPath);
      if (rewritten !== ref.body_markdown) {
        updateDocRow(db, ref.id, { body_markdown: rewritten }, {
          changeSummary: `rewrite link ${existing.path} -> ${nextPath}`,
          searchProjectionEnabled: options.searchProjectionEnabled,
          wikiSizeValidation: options.wikiBacklinkSizes?.get(backlinkReceiptKey(ref, rewritten)),
          preserveRevision: true
        });
      }
    }
  }

  const moved = getDocById(db, existing.id);
  rebuildLinks(db, moved);
  queueSearchIndex(db, moved, 'upsert');
  queueSearchGraphDependents(db, existing);
  if (nextPath !== existing.path) queueSearchGraphDependents(db, moved);
  if (recordMutation) {
    appendEvent(db, 'doc_move', existing.id, `Moved ${existing.path} to ${nextPath}`, {
      old_path: existing.path,
      path: nextPath,
      category,
      sort_order: sortOrder
    });
  }
  return moved;
}

function listWikiFolders(dataRoot, filter: any = {}, config = {}) {
  return withDb(dataRoot, config, (db) => {
    const folders = new Map(db.prepare('SELECT * FROM wiki_folders ORDER BY layer, sort_order, path').all()
      .map((row) => [row.path, { ...row, persisted: true }]));
    const docs = db.prepare("SELECT layer, path FROM wiki_docs WHERE status = 'active'").all();
    for (const doc of docs) {
      const parts = String(doc.path || '').split('/').filter(Boolean);
      if (parts.length <= 1) continue;
      parts.pop();
      for (let index = 1; index <= parts.length; index += 1) {
        const folderPath = parts.slice(0, index).join('/');
        if (!folderPath.startsWith('raw/') && !folderPath.startsWith('wiki/')) continue;
        if (!folders.has(folderPath)) {
          folders.set(folderPath, {
            id: `virtual:${folderPath}`,
            layer: folderLayerFromPath(folderPath),
            path: folderPath,
            name: folderNameFromPath(folderPath),
            sort_order: 0,
            created_at: '',
            updated_at: '',
            persisted: false
          });
        }
      }
    }
    const layer = String(filter.layer || '').trim();
    return ([...folders.values()] as any[]).filter((row) => !layer || row.layer === layer);
  });
}

function listWikiTreeChildren(dataRoot, input: any = {}, config = {}) {
  return withDb(dataRoot, config, (db) => {
    const layer = String(input.layer || '').trim() === 'raw' ? 'raw' : 'wiki';
    const parentPath = normalizeTreeParentPath(input.parentPath || input.path || layer, layer);
    const status = String(input.status || 'active').trim() || 'active';
    const includeBody = input.includeBody === true || input.include_body === true;
    const pageLimit = Math.max(1, Math.min(WIKI_LIST_DOCS_LIMIT_MAX, Number(input.pageLimit || input.limit || 300)));
    const pageOffset = Math.max(0, Math.min(WIKI_LIST_DOCS_LIMIT_MAX, Number(input.pageOffset ?? input.page_offset ?? 0) || 0));
    const prefix = `${parentPath.replace(/\/+$/g, '')}/`;
    const params = {
      layer,
      status,
      prefix,
      prefixEnd: pathPrefixEnd(prefix),
      restStart: prefix.length + 1,
      pageLimit,
      pageOffset
    };

    const directDocCount = Number(db.prepare(
      `SELECT COUNT(*) AS n
       FROM wiki_docs
       WHERE layer = @layer
         AND status = @status
         AND path >= @prefix
         AND path < @prefixEnd
         AND instr(substr(path, @restStart), '/') = 0`
    ).get(params).n || 0);
    const descendantDocCount = Number(db.prepare(
      `SELECT COUNT(*) AS n
       FROM wiki_docs
       WHERE layer = @layer
         AND status = @status
         AND path >= @prefix
         AND path < @prefixEnd`
    ).get(params).n || 0);

    const docRows = db.prepare(
      `SELECT ${includeBody ? '*' : WIKI_LIST_DOCS_METADATA_COLUMNS}
       FROM wiki_docs
        WHERE layer = @layer
          AND status = @status
          AND path >= @prefix
          AND path < @prefixEnd
          AND instr(substr(path, @restStart), '/') = 0
        ORDER BY sort_order ASC, title ASC, path ASC
        LIMIT @pageLimit OFFSET @pageOffset`
    ).all(params).map((row) => rowToDoc(row));

    const derivedFolders = db.prepare(
      `SELECT
         substr(rest, 1, instr(rest, '/') - 1) AS name,
         COUNT(*) AS child_doc_count,
         MAX(updated_at) AS updated_at
       FROM (
         SELECT substr(path, @restStart) AS rest, updated_at
         FROM wiki_docs
         WHERE layer = @layer
           AND status = @status
           AND path >= @prefix
           AND path < @prefixEnd
       )
       WHERE instr(rest, '/') > 0
       GROUP BY name`
    ).all(params);

    const persistedFolders = db.prepare(
      `SELECT *
       FROM wiki_folders
       WHERE layer = @layer
         AND path >= @prefix
         AND path < @prefixEnd
         AND instr(substr(path, @restStart), '/') = 0`
    ).all(params);

    const folders = new Map();
    // An empty nested folder still makes each ancestor reachable when browsing one level at a time.
    const folderAncestors = db.prepare(
      `SELECT substr(rest, 1, instr(rest, '/') - 1) AS name, MAX(updated_at) AS updated_at
       FROM (SELECT substr(path, @restStart) AS rest, updated_at FROM wiki_folders
         WHERE layer = @layer AND path >= @prefix AND path < @prefixEnd)
       WHERE instr(rest, '/') > 0 GROUP BY name`
    ).all(params);
    for (const row of folderAncestors) {
      const folderPath = `${parentPath}/${row.name}`;
      folders.set(folderPath, { id: `virtual:${folderPath}`, layer, path: folderPath, name: row.name,
        sort_order: 0, child_doc_count: 0, created_at: '', updated_at: row.updated_at, persisted: false });
    }
    for (const row of derivedFolders) {
      const name = String(row.name || '').trim();
      if (!name) continue;
      const folderPath = `${parentPath}/${name}`;
      folders.set(folderPath, {
        id: `virtual:${folderPath}`,
        layer,
        path: folderPath,
        name,
        sort_order: 0,
        child_doc_count: Number(row.child_doc_count || 0),
        created_at: '',
        updated_at: String(row.updated_at || ''),
        persisted: false
      });
    }
    for (const row of persistedFolders) {
      const folderPath = String(row.path || '').trim();
      if (!folderPath) continue;
      const previous = folders.get(folderPath) || {};
      folders.set(folderPath, {
        ...previous,
        ...row,
        child_doc_count: Number(previous.child_doc_count || 0),
        persisted: true
      });
    }

    const folderRows = [...folders.values()]
      .sort((a, b) => (
        Number(a.sort_order || 0) - Number(b.sort_order || 0) ||
        String(a.path || '').localeCompare(String(b.path || ''), 'ko')
      ));
    const docs = attachSourceLinkSummaries(db, docRows);
    return {
      layer,
      parentPath,
      folders: folderRows,
      docs,
      direct_doc_count: directDocCount,
      descendant_doc_count: descendantDocCount,
      page_limit: pageLimit,
      page_offset: pageOffset,
      next_page_offset: pageOffset + docs.length,
      has_more_docs: directDocCount > pageOffset + docs.length
    };
  });
}

function createWikiFolder(dataRoot, input: any = {}, config = {}) {
  return withDb(dataRoot, config, (db) => {
    const layer = String(input.layer || 'wiki').trim() === 'raw' ? 'raw' : 'wiki';
    const folderPath = normalizeFolderPath(input.path || input.name, layer);
    const now = isoNow();
    const row = {
      id: randomId('folder'),
      layer: folderLayerFromPath(folderPath),
      path: folderPath,
      name: String(input.name || folderNameFromPath(folderPath)).trim() || folderNameFromPath(folderPath),
      sort_order: Math.max(0, Math.floor(Number(input.sort_order ?? input.sortOrder ?? 0) || 0)),
      created_at: now,
      updated_at: now
    };
    db.prepare(
      `INSERT INTO wiki_folders(id, layer, path, name, sort_order, created_at, updated_at)
       VALUES (@id, @layer, @path, @name, @sort_order, @created_at, @updated_at)
       ON CONFLICT(path) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at`
    ).run(row);
    appendEvent(db, 'folder_create', row.id, `Created folder ${row.path}`, { path: row.path, layer: row.layer });
    return db.prepare('SELECT * FROM wiki_folders WHERE path = ?').get(row.path);
  });
}

function reorderWikiFolders(dataRoot, input: any = {}, config = {}) {
  const paths = (Array.isArray(input.paths) ? input.paths : [])
    .map((value) => normalizeFolderPath(value, 'wiki'));
  if (!paths.length || paths.length > 2000 || new Set(paths).size !== paths.length) {
    throw new Error('wiki_folder_order_invalid');
  }
  const parent = paths[0].split('/').slice(0, -1).join('/');
  if (!parent || paths.some((value) => !value.startsWith('wiki/') || value.split('/').slice(0, -1).join('/') !== parent)) {
    throw new Error('wiki_folder_order_parent_mismatch');
  }
  return withDb(dataRoot, config, (db) => db.transaction(() => {
    const available = new Set(listWikiFolders(dataRoot, { layer: 'wiki' }, config).map((row) => row.path));
    [...available].forEach((folderPath) => {
      const parts = String(folderPath).split('/');
      for (let index = 2; index < parts.length; index += 1) available.add(parts.slice(0, index).join('/'));
    });
    if (paths.some((value) => !available.has(value))) throw new Error('wiki_folder_not_found');
    const now = isoNow();
    const save = db.prepare(`INSERT INTO wiki_folders(id, layer, path, name, sort_order, created_at, updated_at)
      VALUES (@id, 'wiki', @path, @name, @sort_order, @created_at, @updated_at)
      ON CONFLICT(path) DO UPDATE SET sort_order = excluded.sort_order, updated_at = excluded.updated_at`);
    paths.forEach((folderPath, index) => save.run({
      id: randomId('folder'), path: folderPath, name: folderNameFromPath(folderPath),
      sort_order: (index + 1) * 10, created_at: now, updated_at: now
    }));
    appendEvent(db, 'folder_reorder', '', `Reordered collections in ${parent}`, { paths });
    return paths.map((folderPath) => db.prepare('SELECT * FROM wiki_folders WHERE path = ?').get(folderPath));
  })());
}

function wikiFolderRenamePaths(input) {
  const oldPath = normalizeFolderPath(input.path || input.oldPath, input.layer || 'wiki');
  const newPath = normalizeFolderPath(input.newPath || input.path, folderLayerFromPath(oldPath));
  if (folderLayerFromPath(oldPath) !== folderLayerFromPath(newPath)) throw new Error('wiki_folder_layer_change_blocked');
  if (newPath.startsWith(`${oldPath}/`)) throw new Error(`wiki_folder_move_into_self_blocked:${oldPath}:${newPath}`);
  return { oldPath, newPath };
}

function wikiFolderDocuments(db, oldPath) {
  return db.prepare("SELECT id, path FROM wiki_docs WHERE path LIKE ? ESCAPE '!' ORDER BY path")
    .all(`${escapeSqlLike(oldPath)}/%`);
}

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

function ensureSeedDoc(db, input) {
  const existing = getDocByPath(db, input.path);
  if (existing) return existing;
  return insertDocRow(db, input);
}

function schemaSeed() {
  return `# LLM Wiki Schema

## Role split

- Humans write or import content in the Wiki editor, review generated drafts, and explicitly save Wiki pages.
- The LLM organizes and checks Wiki drafts against internal input snapshots, preserving text, images, links and provenance.
- Input snapshots are internal conversion and recovery data, not separately managed Source documents. Legacy raw records and their links remain readable and restorable.
- Wiki pages use one management mode: llm_managed, human_curated, or hybrid. Human-authored content must not be silently discarded.

## Page conventions

- Legacy original path (compatibility only): raw/<slug>.md
- Source summary path: wiki/sources/<slug>.md
- Concept path: wiki/concepts/<slug>.md
- Entity path: wiki/entities/<slug>.md
- Query page path: wiki/queries/<slug>.md
- Internal links use [[path]] or [[path|label]].

## Enforced rules

\`\`\`wiki-rules
{"allowedTypes":["source_summary","concept","entity","synthesis","query"],"allowedCategories":["sources","source_summary","concepts","concept","entities","entity","syntheses","synthesis","queries","query"],"allowedManagementModes":["llm_managed","human_curated","hybrid"],"requiredFields":["summary","category"],"evidenceRequiredForClaims":true}
\`\`\`

## Ingest workflow

1. Open a Wiki draft or import a file, clipboard content or URL into the same editor.
2. Preserve input snapshots, spans, hashes and attachments for review and recovery.
3. Optionally organize and check the content, then save the Wiki drafts.
4. New imports must not create standalone raw documents.
5. Synchronize search projections after saving; preserve human edits and conflict checks.

## Direct edit workflow

1. Direct human edits are allowed for wiki pages.
2. Preserve claims, evidence, source links, and human text unless the edit explicitly replaces them.
3. Keep only the current page body while retaining lightweight edit metadata for conflicts and freshness.
4. LLM edits start from the existing page and linked sources, then return a reviewable change set.

## Maintenance and lint

- Freshness is independent from publication status. For legacy source-linked Wikis, retain revision/hash comparisons during backup and restore.
- Report stale dependencies, orphan pages, broken links, duplicate titles or paths, missing evidence, and vector mismatches.
- Resolve findings by updating source-backed pages or explicitly curating them; do not silently suppress findings.

## Query workflow

1. Search saved, eligible Wiki pages. Input snapshots, unsaved drafts and legacy raw records are excluded from ordinary RAG.
2. Cite retrieved Wiki pages; use original provenance only to explain their origins.
3. Offer to file valuable answers as reviewed wiki/queries/<slug>.md change sets.

`;
}

function wikiIndexMarkdown(db) {
  const rows = db.prepare(
    `SELECT path, title, category, type, summary FROM wiki_docs
     WHERE layer = 'wiki' AND status = 'active'
     ORDER BY CASE WHEN category != '' THEN category WHEN type != '' THEN type ELSE 'uncategorized' END,
              sort_order ASC, path ASC`
  ).all();
  if (!rows.length) return '# Wiki Index\n\n_No active Wiki pages._\n';
  const sections = new Map();
  for (const row of rows) {
    const category = String(row.category || row.type || 'uncategorized').trim() || 'uncategorized';
    const bucket = sections.get(category) || [];
    const label = String(row.title || row.path).replace(/[\[\]|]/g, ' ').replace(/\s+/g, ' ').trim();
    const summary = normalizeBodyText(row.summary || '').replace(/\s+/g, ' ').trim();
    bucket.push(`- [[${row.path}|${label}]]${summary ? ` - ${summary}` : ''}`);
    sections.set(category, bucket);
  }
  const lines = ['# Wiki Index', ''];
  for (const [category, items] of sections) {
    lines.push(`## ${category}`, '', ...items, '');
  }
  return `${lines.join('\n').trim()}\n`;
}

function rebuildWikiIndex(db) {
  const bodyMarkdown = wikiIndexMarkdown(db);
  let existing = getDocByPath(db, 'index.md');
  if (!existing) {
    return insertDocRow(db, {
      layer: 'system',
      type: 'index',
      path: 'index.md',
      title: 'Wiki Index',
      summary: 'Deterministic index of active Wiki pages',
      management_mode: 'system',
      body_markdown: bodyMarkdown,
      origin: 'system'
    }, { searchProjectionEnabled: false, revisionOrigin: 'system', changeSummary: 'rebuild wiki index' });
  }
  if (existing.layer !== 'system' || existing.type !== 'index' || existing.management_mode !== 'system') {
    db.prepare(
      `UPDATE wiki_docs SET layer = 'system', type = 'index', category = '', status = 'active',
       management_mode = 'system', freshness_status = 'current' WHERE id = ?`
    ).run(existing.id);
    existing = getDocById(db, existing.id);
  }
  if (existing.body_markdown === bodyMarkdown && existing.summary === 'Deterministic index of active Wiki pages') return existing;
  return updateDocRow(db, existing.id, {
    body_markdown: bodyMarkdown,
    summary: 'Deterministic index of active Wiki pages',
    management_mode: 'system',
    origin: 'system'
  }, {
    searchProjectionEnabled: false,
    revisionOrigin: 'system',
    changeSummary: 'rebuild wiki index',
    allowSystemPageMutation: true
  });
}

function appendLog(db, eventType, title, bullets = []) {
  const existing = getDocByPath(db, 'log.md');
  const date = isoNow().slice(0, 10);
  const entry = [`## [${date}] ${eventType} | ${title || 'LLM Wiki'}`, '', ...bullets.map((b) => `- ${b}`), ''].join('\n');
  if (!existing) {
    return insertDocRow(db, {
      layer: 'system',
      type: 'log',
      path: 'log.md',
      title: 'Log',
      summary: 'Wiki event timeline',
      body_markdown: `# Log\n\n${entry}`
    });
  }
  return updateDocRow(db, existing.id, {
    body_markdown: `${existing.body_markdown.trim()}\n\n${entry}`,
    summary: 'Wiki event timeline'
  }, {
    changeSummary: `append log ${eventType}`,
    revisionOrigin: 'system',
    searchProjectionEnabled: false,
    allowSystemPageMutation: true
  });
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
  if (pendingProjectionCount > 0) {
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
    const originals = importV2KbZip(dataRoot, originalArchive, { conflictPolicy: 'skip' }, config);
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

function withDb(dataRoot, config, fn) {
  const db = openWikiDb(dataRoot, config);
  return fn(db);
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

function rowToDoc(row) {
  if (!row) return null;
  return {
    ...row,
    tags: (() => {
      try {
        const parsed = JSON.parse(row.tags_json || '[]');
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    })()
  };
}

function sourceLinkSummaryForRaw(db, rawPath) {
  const rows = db.prepare(
    `SELECT wiki_doc_id, wiki_path, link_type, updated_at
     FROM wiki_source_links
     WHERE raw_path = ?
     ORDER BY updated_at DESC, wiki_path ASC`
  ).all(rawPath);
  return {
    wiki_link_count: rows.length,
    linked_wiki_paths: rows.map((row) => row.wiki_path).filter(Boolean),
    linked_wiki_docs: rows
  };
}

function sourceLinkFreshness(doc, rows) {
  if (!doc || doc.layer !== 'wiki') return String(doc?.freshness_status || 'current');
  const stored = String(doc.freshness_status || 'current');
  if (stored === 'conflict') return 'conflict';
  const links = Array.isArray(rows) ? rows : [];
  if (links.some((row) => (
    Number(row.raw_exists ?? 1) === 0 ||
    Number(row.raw_revision || 1) !== Number(row.current_raw_revision || row.raw_revision || 1) ||
    String(row.raw_hash || '') !== String(row.current_raw_hash || '')
  ))) return 'needs_refresh';
  if (stored === 'draft_ready') return 'draft_ready';
  return links.length ? 'current' : stored;
}

function attachSourceLinkSummary(db, doc) {
  if (!doc) return doc;
  if (doc.layer === 'raw') {
    return { ...doc, ...sourceLinkSummaryForRaw(db, doc.path) };
  }
  const rows = db.prepare(
    `SELECT sl.raw_path, sl.raw_revision, sl.raw_hash, sl.link_type, sl.updated_at,
            CASE WHEN raw.id IS NULL THEN 0 ELSE 1 END AS raw_exists,
            raw.id AS current_raw_doc_id, raw.source_revision AS current_raw_revision,
            raw.content_hash AS current_raw_hash
     FROM wiki_source_links sl
     LEFT JOIN wiki_docs raw ON raw.path = sl.raw_path AND raw.layer = 'raw'
     WHERE sl.wiki_doc_id = ?
     ORDER BY sl.updated_at DESC, sl.raw_path ASC`
  ).all(doc.id);
  return {
    ...doc,
    status: doc.status === 'stale' ? 'active' : doc.status,
    freshness_status: sourceLinkFreshness(doc, rows),
    source_link_count: rows.length,
    linked_raw_paths: rows.map((row) => row.raw_path).filter(Boolean),
    source_links: rows
  };
}

function shouldScheduleSearchProjectionForConfig(cfg: any = {}) {
  return String(cfg.searchSyncMode || 'manual') === 'after_commit';
}

function uniqueStrings(values) {
  return [...new Set((Array.isArray(values) ? values : [])
    .map((value) => String(value || '').trim())
    .filter(Boolean))];
}

function chunks(values, size = 900) {
  const out = [];
  for (let index = 0; index < values.length; index += size) {
    out.push(values.slice(index, index + size));
  }
  return out;
}

function selectSourceLinksByColumn(db, column, values) {
  const columnName = column === 'raw_path' ? 'raw_path' : 'wiki_doc_id';
  const uniqueValues = uniqueStrings(values);
  if (!uniqueValues.length) return [];
  const rows = [];
  for (const chunk of chunks(uniqueValues)) {
    const marks = chunk.map(() => '?').join(', ');
    rows.push(...db.prepare(
      `SELECT sl.wiki_doc_id, sl.wiki_path, sl.raw_path, sl.raw_revision, sl.raw_hash, sl.link_type, sl.updated_at,
              CASE WHEN raw.id IS NULL THEN 0 ELSE 1 END AS raw_exists,
              raw.id AS current_raw_doc_id, raw.source_revision AS current_raw_revision,
              raw.content_hash AS current_raw_hash
       FROM wiki_source_links sl
       LEFT JOIN wiki_docs raw ON raw.path = sl.raw_path AND raw.layer = 'raw'
       WHERE sl.${columnName} IN (${marks})`
    ).all(...chunk));
  }
  return rows;
}

function compareSourceLinkRows(pathKey) {
  return (a, b) => (
    String(b.updated_at || '').localeCompare(String(a.updated_at || '')) ||
    String(a[pathKey] || '').localeCompare(String(b[pathKey] || ''))
  );
}

function attachSourceLinkSummaries(db, docs) {
  const rows = (Array.isArray(docs) ? docs : []).filter(Boolean);
  if (!rows.length) return rows;
  const rawPaths = uniqueStrings(rows.filter((doc) => doc.layer === 'raw').map((doc) => doc.path));
  const wikiIds = uniqueStrings(rows.filter((doc) => doc.layer !== 'raw').map((doc) => doc.id));
  const rawLinkRows = selectSourceLinksByColumn(db, 'raw_path', rawPaths);
  const wikiLinkRows = selectSourceLinksByColumn(db, 'wiki_doc_id', wikiIds);
  const rawLinksByPath = new Map();
  const wikiLinksById = new Map();

  for (const link of rawLinkRows) {
    const rawPath = String(link.raw_path || '').trim();
    if (!rawPath) continue;
    const bucket = rawLinksByPath.get(rawPath) || [];
    bucket.push({
      wiki_doc_id: link.wiki_doc_id,
      wiki_path: link.wiki_path,
      link_type: link.link_type,
      updated_at: link.updated_at
    });
    rawLinksByPath.set(rawPath, bucket);
  }

  for (const link of wikiLinkRows) {
    const wikiDocId = String(link.wiki_doc_id || '').trim();
    if (!wikiDocId) continue;
    const bucket = wikiLinksById.get(wikiDocId) || [];
    bucket.push({
      raw_path: link.raw_path,
      raw_revision: link.raw_revision,
      raw_hash: link.raw_hash,
      link_type: link.link_type,
      updated_at: link.updated_at,
      raw_exists: link.raw_exists,
      current_raw_doc_id: link.current_raw_doc_id,
      current_raw_revision: link.current_raw_revision,
      current_raw_hash: link.current_raw_hash
    });
    wikiLinksById.set(wikiDocId, bucket);
  }

  return rows.map((doc) => {
    if (doc.layer === 'raw') {
      const links = (rawLinksByPath.get(doc.path) || []).sort(compareSourceLinkRows('wiki_path'));
      return {
        ...doc,
        wiki_link_count: links.length,
        linked_wiki_paths: links.map((row) => row.wiki_path).filter(Boolean),
        linked_wiki_docs: links
      };
    }
    const links = (wikiLinksById.get(doc.id) || []).sort(compareSourceLinkRows('raw_path'));
    return {
      ...doc,
      status: doc.status === 'stale' ? 'active' : doc.status,
      freshness_status: sourceLinkFreshness(doc, links),
      source_link_count: links.length,
      linked_raw_paths: links.map((row) => row.raw_path).filter(Boolean),
      source_links: links
    };
  });
}

function listWikiDocs(dataRoot, filter: any = {}, config = {}) {
  return withDb(dataRoot, config, (db) => {
    const where = [];
    const params: any = {};
    if (filter.layer) {
      where.push('layer = @layer');
      params.layer = String(filter.layer);
    }
    if (filter.type) {
      where.push('type = @type');
      params.type = String(filter.type);
    }
    if (filter.status) {
      where.push('status = @status');
      params.status = String(filter.status);
    }
    if (filter.parentPath) {
      const parentPath = normalizeTreeParentPath(filter.parentPath, filter.layer === 'raw' ? 'raw' : 'wiki');
      params.prefix = `${parentPath}/`;
      params.prefixEnd = pathPrefixEnd(params.prefix);
      params.restStart = params.prefix.length + 1;
      where.push("path >= @prefix AND path < @prefixEnd AND instr(substr(path, @restStart), '/') = 0");
    }
    if (Array.isArray(filter.paths)) {
      params.paths = JSON.stringify(filter.paths);
      where.push('path IN (SELECT value FROM json_each(@paths))');
    }
    const category = String(filter.category || '').trim();
    if (category && category !== 'all') {
      where.push("(CASE WHEN category != '' THEN category WHEN type != '' THEN type ELSE 'uncategorized' END) = @category");
      params.category = category;
    }
    const tag = String(filter.tag || '').trim();
    if (tag) {
      where.push("(' ' || lower(tags_text) || ' ') LIKE @tag");
      params.tag = `% ${tag.toLowerCase()} %`;
    }
    const sourceFilter = String(filter.source || filter.sourceFilter || filter.source_filter || '').trim();
    if (sourceFilter === 'linked') {
      where.push('EXISTS (SELECT 1 FROM wiki_source_links sl WHERE sl.wiki_doc_id = wiki_docs.id)');
    } else if (sourceFilter === 'unlinked') {
      where.push('NOT EXISTS (SELECT 1 FROM wiki_source_links sl WHERE sl.wiki_doc_id = wiki_docs.id)');
    }
    const q = String(filter.query || '').trim().toLowerCase();
    if (q) {
      const searchScope = String(filter.searchScope || filter.search_scope || 'all').trim();
      if (searchScope === 'title') {
        where.push('(lower(title) LIKE @q OR lower(path) LIKE @q)');
      } else if (searchScope === 'tag') {
        where.push('lower(tags_text) LIKE @q');
      } else {
        where.push('(lower(title) LIKE @q OR lower(path) LIKE @q OR lower(summary) LIKE @q OR lower(body_text) LIKE @q OR lower(tags_text) LIKE @q)');
      }
      params.q = `%${q}%`;
    }
    const includeBody = filter.includeBody === true || filter.include_body === true;
    const columns = includeBody ? '*' : WIKI_LIST_DOCS_METADATA_COLUMNS;
    const sort = String(filter.sort || filter.sortMode || filter.sort_mode || '').trim();
    const direction = String(filter.sortDirection || '').trim() === 'desc' ? 'DESC' : 'ASC';
    const updatedDirection = String(filter.sortDirection || '').trim() === 'asc' ? 'ASC' : 'DESC';
    const orderSql = sort === 'title'
      ? `title ${direction}, path ASC`
      : sort === 'sidebar'
        ? "(CASE WHEN category != '' THEN category WHEN type != '' THEN type ELSE 'uncategorized' END) ASC, sort_order ASC, (length(path) - length(replace(path, '/', ''))) ASC, path ASC"
        : sort === 'source'
          ? `(SELECT COUNT(*) FROM wiki_source_links sl WHERE sl.wiki_doc_id = wiki_docs.id) ${updatedDirection}, updated_at DESC, path ASC`
          : `updated_at ${updatedDirection}, path ASC`;
    const sql = `SELECT ${columns} FROM wiki_docs ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY ${orderSql} LIMIT @limit OFFSET @offset`;
    params.limit = Math.max(1, Math.min(WIKI_LIST_DOCS_LIMIT_MAX, Number(filter.limit || WIKI_LIST_DOCS_DEFAULT_LIMIT)));
    params.offset = Math.max(0, Math.min(WIKI_LIST_DOCS_LIMIT_MAX, Number(filter.offset ?? filter.pageOffset ?? filter.page_offset ?? 0) || 0));
    return attachSourceLinkSummaries(db, db.prepare(sql).all(params).map((row) => rowToDoc(row)));
  });
}

// Keyset enumeration is independent of search ranking and its top-K limit.
// Hydrate freshness before counting a row: linked sources can invalidate Wiki text.
function listWikiEvidencePage(dataRoot, input: any = {}, config = {}) {
  return withDb(dataRoot, config, (db) => {
    const prefix = String(input.pathPrefix || 'wiki/');
    const limit = Math.max(1, Math.min(50, Number(input.limit || 25)));
    let after = String(input.afterPath || '');
    const approved = [];
    const query = db.prepare(`SELECT ${WIKI_LIST_DOCS_METADATA_COLUMNS} FROM wiki_docs
      WHERE layer = 'wiki' AND status IN ('active', 'stale') AND path > @after
        AND substr(path, 1, length(@prefix)) = @prefix
      ORDER BY path ASC LIMIT 100`);
    while (approved.length <= limit) {
      const rows = query.all({ after, prefix });
      if (!rows.length) break;
      for (const doc of attachSourceLinkSummaries(db, rows.map(rowToDoc))) {
        if (doc.status === 'active' && doc.freshness_status === 'current' && doc.path.endsWith('.md')) approved.push(doc);
        if (approved.length > limit) break;
      }
      after = rows.at(-1).path;
      if (rows.length < 100) break;
    }
    const hasMore = approved.length > limit;
    const documents = approved.slice(0, limit).map(doc => ({ path: doc.path, title: doc.title,
      revision: doc.revision, summary: String(doc.summary || '').slice(0, 500), source_uri: `wiki:${doc.path}` }));
    return { documents, pagination: { returned: documents.length, hasMore,
      nextAfterPath: hasMore ? documents.at(-1).path : null }, pathPrefix: prefix, consistency: 'live_keyset' };
  });
}

function getWikiDoc(dataRoot, idOrPath, config: any = {}) {
  return withDb(dataRoot, config, (db) => {
    const doc = attachSourceLinkSummary(db, rowToDoc(getDocById(db, idOrPath)));
    if (!doc) return null;
    const links = db.prepare('SELECT * FROM wiki_links WHERE from_doc_id = ? ORDER BY target_path').all(doc.id);
    const backlinks = db.prepare(
      `SELECT l.*, d.path AS from_path, d.title AS from_title
       FROM wiki_links l
       LEFT JOIN wiki_docs d ON d.id = l.from_doc_id
       WHERE l.target_path = ?
       ORDER BY d.path, l.from_doc_id`
    ).all(doc.path);
    const claims = db.prepare('SELECT * FROM wiki_claims WHERE doc_id = ? ORDER BY claim_id').all(doc.id);
    const evidence = db.prepare('SELECT * FROM wiki_evidence WHERE doc_id = ? ORDER BY claim_id, evidence_id').all(doc.id);
    const sourceEvidence = db.prepare(
      `SELECT e.*, d.path AS referencing_path, d.title AS referencing_title
       FROM wiki_evidence e
       LEFT JOIN wiki_docs d ON d.id = e.doc_id
       WHERE e.source_path = ?
       ORDER BY d.path, e.claim_id, e.evidence_id`
    ).all(doc.path);
    const sizeContract=require('./knowledge/wikiStoredSize').storedWikiSize(db,doc.id);
    return { ...doc, links, backlinks, claims, evidence, sourceEvidence,...(sizeContract ? {sizePolicy:sizeContract.sizePolicy} : {}) };
  });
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

function materializeSourceUnitKind(text, forcedKind = '') {
  if (forcedKind) return forcedKind;
  const value = String(text || '').trim();
  if (/^ {0,3}(?:```|~~~)/.test(value) || /^(?: {4}|\t)/.test(value)) return 'code';
  if (/^#{1,6}\s+/.test(value)) return 'heading';
  if (/^\s*(?:[-*+]\s+|\d+[.)]\s+)/.test(value)) return 'list';
  if (/^\s*\|.*\|\s*$/m.test(value)) return 'table';
  if (/^\s*>/.test(value)) return 'blockquote';
  if (/\b(?:ERROR|Exception|Traceback|unsupported|failed)\b[:\s]/i.test(value)) return 'error';
  if (/^\s*(?:CREATE|ALTER|DROP|SELECT|INSERT|UPDATE|DELETE|MATCH|GRAPH_TABLE|WITH|EXPLAIN|npm|node|git|curl|docker|kubectl|psql)\b/i.test(value)) return 'command';
  return 'paragraph';
}

function materializeExactLiterals(text, kind = '') {
  const value = String(text || '');
  const literals = [];
  const push = (item) => {
    const normalized = String(item || '').trim();
    if (normalized && normalized.length <= 320 && !literals.includes(normalized)) literals.push(normalized);
  };
  const patterns = [
    /`([^`\n]{1,300})`/g,
    /\bhttps?:\/\/[^\s<>()]+/gi,
    /(?:^|[\s"'(])([A-Za-z]:\\[^\r\n"'<>|]+|(?:\.{0,2}\/)?[\w.-]+(?:\/[\w.@%+~=-]+)+)/gm,
    /(?:\b\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\b|\d{4}년\s*\d{1,2}월\s*\d{1,2}일)/g,
    /\b(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:\s*(?:Z|[+-]\d{2}:\d{2}))?\b/g,
    /\b[A-Za-z][A-Za-z0-9]*(?:[_:][A-Za-z0-9][A-Za-z0-9_.:-]{1,100}|-\d{2,}[A-Za-z0-9-]*)\b/g,
    /\b(?:v?\d+\.\d+(?:\.\d+)*(?:[-+][A-Za-z0-9.-]+)?|CVE-\d{4}-\d+|[0-9a-f]{8}-[0-9a-f-]{27,}|[0-9a-f]{12,})\b/gi,
    /\b\d+(?:[.,]\d+)*(?:%|ms|s|KB|MB|GB|TB|개|건)\b/gi
  ];
  for (const pattern of patterns) {
    for (const match of value.matchAll(pattern)) push(match[1] || match[0]);
  }
  for (const match of value.matchAll(/\b\d{1,9}\b/g)) {
    const start = Number(match.index || 0);
    const end = start + String(match[0] || '').length;
    const adjacent = `${value[start - 1] || ''}${value[end] || ''}`;
    if (/[A-Za-z0-9_.:/-]/.test(adjacent)) continue;
    push(match[0]);
  }
  if (['code', 'command', 'table'].includes(String(kind))) {
    for (const line of value.split(/\r?\n/)) {
      if (String(kind) === 'table') {
        for (const cell of line.split('|').map((cell) => cell.trim()).filter(Boolean)) push(cell);
      } else if (line.trim()) {
        push(line);
      }
      if (literals.length >= 24) break;
    }
  }
  return literals.slice(0, 24);
}

function materializeMarkdownLines(source) {
  const rows = [];
  let cursor = 0;
  while (cursor < source.length) {
    const newline = source.indexOf('\n', cursor);
    const end = newline >= 0 ? newline + 1 : source.length;
    let contentEnd = newline >= 0 ? newline : source.length;
    if (contentEnd > cursor && source[contentEnd - 1] === '\r') contentEnd -= 1;
    rows.push({
      start: cursor,
      end,
      text: source.slice(cursor, contentEnd)
    });
    cursor = end;
  }
  return rows;
}

function materializeMarkdownBlocks(value) {
  const source = String(value || '');
  const rows = materializeMarkdownLines(source);
  const isBlank = (row) => !row || /^\s*$/.test(row.text);
  const isFence = (row) => row && row.text.match(/^ {0,3}(`{3,}|~{3,})/);
  const isList = (row) => row && /^ {0,3}(?:[-+*]|\d+[.)])(?:[ \t]+|$)/.test(row.text);
  const isIndented = (row) => row && /^(?: {2,}|\t)\S/.test(row.text);
  const isQuote = (row) => row && /^ {0,3}>/.test(row.text);
  const isAtxHeading = (row) => row && /^ {0,3}#{1,6}(?:[ \t]+|$)/.test(row.text);
  const isThematicBreak = (row) => row && /^ {0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/.test(row.text);
  const isTableDelimiter = (row) => row && /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(row.text);
  const isPipeRow = (row) => row && row.text.includes('|');
  const isHtmlStart = (row) => row && /^\s*<(?:!--|\/?(?:address|article|aside|blockquote|details|dialog|div|dl|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|main|nav|ol|p|pre|script|section|style|summary|table|textarea|ul)\b)/i.test(row.text);
  const nextNonBlank = (start) => {
    let index = start;
    while (index < rows.length && isBlank(rows[index])) index += 1;
    return index;
  };

  const rawBlocks = [];
  let index = nextNonBlank(0);
  const prefix = rows.length && index < rows.length ? source.slice(0, rows[index].start) : source;
  while (index < rows.length) {
    const startIndex = index;
    let endIndex = index + 1;
    let kind = '';
    const line = rows[index];
    const fence = isFence(line);

    if (startIndex === nextNonBlank(0) && /^---\s*$/.test(line.text.replace(/^\uFEFF/, ''))) {
      kind = 'frontmatter';
      while (endIndex < rows.length) {
        const closing = rows[endIndex].text;
        endIndex += 1;
        if (/^(?:---|\.\.\.)\s*$/.test(closing)) break;
      }
    } else if (fence) {
      kind = 'code';
      const marker = fence[1][0];
      const minimum = fence[1].length;
      const closingPattern = new RegExp(`^ {0,3}${marker === '`' ? '`' : '~'}{${minimum},}\\s*$`);
      while (endIndex < rows.length) {
        const closing = rows[endIndex].text;
        endIndex += 1;
        if (closingPattern.test(closing)) break;
      }
    } else if (/^(?: {4}|\t)/.test(line.text)) {
      kind = 'code';
      while (endIndex < rows.length) {
        if (/^(?: {4}|\t)/.test(rows[endIndex].text)) {
          endIndex += 1;
          continue;
        }
        if (isBlank(rows[endIndex])) {
          const next = nextNonBlank(endIndex);
          if (next < rows.length && /^(?: {4}|\t)/.test(rows[next].text)) {
            endIndex = next;
            continue;
          }
        }
        break;
      }
    } else if (isPipeRow(line) && isTableDelimiter(rows[index + 1])) {
      kind = 'table';
      endIndex = index + 2;
      while (endIndex < rows.length && !isBlank(rows[endIndex]) && isPipeRow(rows[endIndex])) endIndex += 1;
    } else if (isList(line)) {
      kind = 'list';
      while (endIndex < rows.length) {
        if (isList(rows[endIndex]) || isIndented(rows[endIndex])) {
          endIndex += 1;
          continue;
        }
        if (!isBlank(rows[endIndex])) {
          const next = rows[endIndex];
          if (
            isFence(next) || isQuote(next) || isAtxHeading(next) || isThematicBreak(next)
            || isHtmlStart(next) || (isPipeRow(next) && isTableDelimiter(rows[endIndex + 1]))
          ) break;
          // CommonMark permits an unindented lazy continuation directly after
          // a list item. Keep it inside the compound list block.
          endIndex += 1;
          continue;
        }
        if (isBlank(rows[endIndex])) {
          const next = nextNonBlank(endIndex);
          if (next < rows.length && (isList(rows[next]) || isIndented(rows[next]))) {
            endIndex = next;
            continue;
          }
        }
        break;
      }
    } else if (isQuote(line)) {
      kind = 'blockquote';
      while (endIndex < rows.length) {
        if (isQuote(rows[endIndex])) {
          endIndex += 1;
          continue;
        }
        if (!isBlank(rows[endIndex])) {
          const next = rows[endIndex];
          if (
            isFence(next) || isList(next) || isAtxHeading(next) || isThematicBreak(next)
            || isHtmlStart(next) || (isPipeRow(next) && isTableDelimiter(rows[endIndex + 1]))
          ) break;
          // Lazy blockquote continuation lines do not repeat the `>` marker.
          endIndex += 1;
          continue;
        }
        if (isBlank(rows[endIndex])) {
          const next = nextNonBlank(endIndex);
          if (next < rows.length && isQuote(rows[next])) {
            endIndex = next;
            continue;
          }
        }
        break;
      }
    } else if (isHtmlStart(line)) {
      kind = 'html';
      const comment = /^\s*<!--/.test(line.text);
      const opaqueTag = line.text.match(/^\s*<(script|style|pre|textarea)\b/i)?.[1]?.toLowerCase() || '';
      const opaqueClosing = opaqueTag ? new RegExp(`<\\/${opaqueTag}\\s*>`, 'i') : null;
      while (endIndex < rows.length) {
        if (comment && rows[endIndex - 1].text.includes('-->')) break;
        if (opaqueClosing && opaqueClosing.test(rows[endIndex - 1].text)) break;
        if (!comment && !opaqueClosing && isBlank(rows[endIndex])) break;
        endIndex += 1;
      }
    } else if (isAtxHeading(line)) {
      kind = 'heading';
    } else if (isThematicBreak(line)) {
      kind = 'thematic_break';
    } else {
      kind = 'paragraph';
      while (endIndex < rows.length && !isBlank(rows[endIndex])) {
        const next = rows[endIndex];
        if (endIndex === startIndex + 1 && /^ {0,3}(?:=+|-+)\s*$/.test(next.text)) {
          kind = 'heading';
          endIndex += 1;
          break;
        }
        if (
          isFence(next) || isList(next) || isQuote(next) || isAtxHeading(next) || isThematicBreak(next)
          || isHtmlStart(next) || /^(?: {4}|\t)/.test(next.text)
          || (isPipeRow(next) && isTableDelimiter(rows[endIndex + 1]))
        ) break;
        endIndex += 1;
      }
    }

    const startOffset = rows[startIndex].start;
    const endOffset = rows[Math.max(startIndex, endIndex - 1)].end;
    const separatorEndIndex = nextNonBlank(endIndex);
    const separatorEndOffset = separatorEndIndex < rows.length ? rows[separatorEndIndex].start : source.length;
    const markdown = source.slice(startOffset, endOffset);
    rawBlocks.push({
      kind: materializeSourceUnitKind(markdown, kind),
      markdown,
      text: markdown,
      separatorAfter: source.slice(endOffset, separatorEndOffset),
      startOffset,
      endOffset
    });
    index = separatorEndIndex;
  }

  const occurrenceByHash = new Map();
  const blocks = rawBlocks.map((block, blockIndex) => {
    const hash = sha256(`${block.kind}\n${block.markdown}`);
    const occurrence = Number(occurrenceByHash.get(hash) || 0) + 1;
    occurrenceByHash.set(hash, occurrence);
    const blockId = `source-block-${hash.slice(0, 12)}-${Number(block.startOffset || 0).toString(36)}-${occurrence}`;
    return {
      blockId,
      unitId: blockId,
      index: blockIndex + 1,
      hash,
      ...block,
      exactLiterals: materializeExactLiterals(block.markdown, block.kind)
    };
  });
  return { prefix, blocks };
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

function materializeEvidenceTerms(value) {
  const ignored = new Set(['this', 'that', 'with', 'from', 'into', 'about', 'source', 'wiki', '문서', '원본', '대한']);
  return Array.from(new Set(
    (String(value || '').toLowerCase().match(/[a-z0-9가-힣][a-z0-9가-힣_.-]{1,}/g) || [])
      .filter((term) => term.length >= 2 && !ignored.has(term))
  ));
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

function materializeClaimRelevantToUnit(unit, claim) {
  const terms = tokenizeForSearch(normalizeBodyText(unit?.text || unit?.markdown || ''), {
    maxTokens: 24,
    dropStopwords: true
  });
  if (!terms.length) return true;
  const matched = countTokenMatches(String(claim?.bodyExcerpt || ''), terms);
  const required = Math.max(1, Math.min(8, Math.ceil(terms.length * 0.35)));
  return matched.length >= required;
}

function materializeLogicalCueMissing(unit, claim) {
  const source = normalizeBodyText(unit?.text || unit?.markdown || '');
  const target = normalizeBodyText(claim?.bodyExcerpt || '');
  const missing = [];
  const cueWindow = (value, match, stopAtBoundary = false) => {
    const text = String(value || '');
    const start = Math.max(0, Number(match.index || 0) - 48);
    let end = Math.min(text.length, Number(match.index || 0) + String(match[0] || '').length + 160);
    if (stopAtBoundary) {
      const cueEnd = Number(match.index || 0) + String(match[0] || '').length;
      const boundary = text.slice(cueEnd, end).search(/\b(?:except for|other than|excluding|except|only if|unless|provided that|if|when)\b/i);
      if (boundary >= 0) end = cueEnd + boundary;
    }
    return text.slice(start, end);
  };
  const compareCue = (label, sourcePattern, targetPattern, options: any = {}) => {
    const sourceMatch = source.match(sourcePattern);
    if (!sourceMatch) return;
    const targetMatch = target.match(targetPattern);
    if (!targetMatch) {
      missing.push(label);
      return;
    }
    if (String(sourceMatch[0] || '').toLowerCase() !== String(targetMatch[0] || '').toLowerCase()) {
      missing.push(`${label}_polarity`);
      return;
    }
    if (!options.comparePredicate) return;
    const sourceTerms = tokenizeForSearch(cueWindow(source, sourceMatch, options.stopAtBoundary === true), { maxTokens: 16, dropStopwords: true });
    const targetTerms = countTokenMatches(cueWindow(target, targetMatch, options.stopAtBoundary === true), sourceTerms);
    if (sourceTerms.some((term) => !targetTerms.includes(term))) missing.push(`${label}_predicate`);
  };
  compareCue('negation', /\b(?:do not|does not|did not|must not|shall not|cannot|can not|never|no|without)\b/i, /\b(?:do not|does not|did not|must not|shall not|cannot|can not|never|no|without)\b/i, { comparePredicate: true, stopAtBoundary: true });
  compareCue('negation', /(?:안\s+된(?:다|다고|다면)|지\s+않(?:는다|다|음|아|고)|하지\s+않(?:는다|다|음|아|고)|금지(?:한다|된다|됨)?|불가(?:하다|함)?|없(?:다|는|음)|못\s+\S+)/, /(?:안\s+된(?:다|다고|다면)|지\s+않(?:는다|다|음|아|고)|하지\s+않(?:는다|다|음|아|고)|금지(?:한다|된다|됨)?|불가(?:하다|함)?|없(?:다|는|음)|못\s+\S+)/, { comparePredicate: true, stopAtBoundary: true });
  compareCue('condition', /\b(?:only if|unless|provided that|if|when)\b/i, /\b(?:only if|unless|provided that|if|when)\b/i, { comparePredicate: true });
  compareCue('condition', /(?:경우에만|때에만|시에만|에만|이라면|라면|하면|할\s+때)/, /(?:경우에만|때에만|시에만|에만|이라면|라면|하면|할\s+때)/, { comparePredicate: true });
  compareCue('exception', /\b(?:except for|other than|excluding|except)\b/i, /\b(?:except for|other than|excluding|except)\b/i);
  compareCue('exception', /(?:제외하고|제외한|예외로|외에는|빼고)/, /(?:제외하고|제외한|예외로|외에는|빼고)/);
  const decisionPattern = /(?:\b(?:decision\s*[:\-]|(?:we\s+)?decided\s+(?:to\s+)?|(?:approve|reject)(?:d)?\s+(?:the\s+)?(?:plan|proposal|request|deployment)\b)|결정\s*[:：-]|(?:승인|거절|보류|연기)하기로\s+결정)/i;
  const sourceDecision = source.match(decisionPattern);
  if (sourceDecision) {
    const targetDecision = target.match(decisionPattern);
    const sourceTerms = tokenizeForSearch(cueWindow(source, sourceDecision), { maxTokens: 16, dropStopwords: true });
    const targetTerms = targetDecision ? countTokenMatches(cueWindow(target, targetDecision), sourceTerms) : [];
    if (!targetDecision || sourceTerms.some((term) => !targetTerms.includes(term))) missing.push('decision');
  }
  return missing;
}

function materializeCoverageReport(materialized, context: any = {}) {
  const sourceUnits = Array.isArray(context?.sourceUnits) ? context.sourceUnits : [];
  const unitById = new Map(sourceUnits.map((unit) => [String(unit.unitId || ''), unit]));
  const claims = [];
  for (const change of Array.isArray(materialized?.changes) ? materialized.changes : []) {
    if (change.changeType === 'delete') continue;
    const bodyMarkdown = String(change.bodyMarkdown || '');
    const body = {
      targetPath: String(change.path || ''),
      bodyMarkdown,
      visibleBodyMarkdown: bodyMarkdown.replace(/<!--[\s\S]*?-->/g, ' ')
    };
    for (const claim of Array.isArray(change.claims) ? change.claims : []) claims.push({ ...claim, ...body });
  }
  const claimsByUnitId = new Map();
  for (const claim of claims) {
    for (const sourceUnitId of Array.isArray(claim.sourceUnitIds) ? claim.sourceUnitIds : []) {
      const unitId = String(sourceUnitId || '');
      if (!unitId) continue;
      const rows = claimsByUnitId.get(unitId) || [];
      rows.push(claim);
      claimsByUnitId.set(unitId, rows);
    }
  }
  const omissionById = new Map<string, any>((Array.isArray(materialized?.omissions) ? materialized.omissions : [])
    .filter((row) => unitById.has(String(row?.unitId || '')))
    .map((row) => [String(row.unitId), row]));
  const units = sourceUnits.map((unit) => {
    const unitId = String(unit.unitId || '');
    const exactSourceText = String(unit.text || unit.markdown || '');
    const routedClaims = (claimsByUnitId.get(unitId) || [])
      .map((claim) => exactSourceText && claim.bodyMarkdown.includes(exactSourceText)
        ? { ...claim, bodyExcerpt: exactSourceText, sourceUnitPreservedVerbatim: true }
        : claim)
      .filter((claim) =>
        claim.status !== 'unsupported'
        && claim.bodyExcerpt
        && (claim.sourceUnitPreservedVerbatim || claim.visibleBodyMarkdown.includes(claim.bodyExcerpt))
        && materializeClaimRelevantToUnit(unit, claim)
      );
    const routedClaimRows = routedClaims.map((claim) => ({
      claim,
      logicalCueMissing: materializeLogicalCueMissing(unit, claim)
    }));
    const logicalCueMissing = Array.from(new Set(routedClaimRows.flatMap((row) => row.logicalCueMissing)));
    const mappedClaims = routedClaimRows
      .filter((row) => !row.logicalCueMissing.length)
      .map((row) => row.claim);
    const coveredBy = mappedClaims.map((claim) => ({
      targetPath: claim.targetPath,
      claimId: String(claim.claimId || ''),
      bodyExcerpt: claim.bodyExcerpt
    }));
    const literalMissing = (Array.isArray(unit.exactLiterals) ? unit.exactLiterals : []).filter((literal) =>
      !mappedClaims.some((claim) => claim.bodyMarkdown.includes(String(literal)))
    );
    const omission = omissionById.get(unitId) || null;
    const status = mappedClaims.length && !literalMissing.length ? 'covered' : omission ? 'omitted' : 'missing';
    return {
      unitId,
      index: Number(unit.index || 0),
      hash: String(unit.hash || ''),
      kind: String(unit.kind || 'paragraph'),
      text: String(unit.text || ''),
      startOffset: Number(unit.startOffset || 0),
      endOffset: Number(unit.endOffset || 0),
      exactLiterals: Array.isArray(unit.exactLiterals) ? unit.exactLiterals : [],
      literalMissing,
      logicalCueMissing,
      coveredBy,
      status,
      omissionReason: omission ? String(omission.reason || '') : '',
      omissionNote: omission ? String(omission.note || '') : ''
    };
  });
  const coveredCount = units.filter((unit) => unit.status === 'covered').length;
  const omittedCount = units.filter((unit) => unit.status === 'omitted').length;
  const missingCount = units.filter((unit) => unit.status === 'missing').length;
  return {
    version: MATERIALIZE_COVERAGE_VERSION,
    status: missingCount ? 'incomplete' : omittedCount ? 'omitted' : 'complete',
    sourceUnitCount: units.length,
    coveredCount,
    omittedCount,
    missingCount,
    coveragePercent: units.length ? Math.round((coveredCount / units.length) * 1000) / 10 : 100,
    units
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

function changeSetDocumentRows(input: any = {}) {
  if (Array.isArray(input.documents)) return input.documents;
  if (Array.isArray(input.changes)) return input.changes;
  if (Array.isArray(input.items)) return input.items;
  if (input.document && typeof input.document === 'object') return [input.document];
  return [];
}

function changeSetSnapshot(db, doc) {
  if (!doc) return null;
  const row = getDocById(db, doc?.id || doc);
  if (!row) return null;
  return {
    ...docRevisionSnapshot(db, row),
    revision: Number(row.revision || 1)
  };
}

function editableSnapshotHash(snapshot: any = {}) {
  const row = asObject(snapshot);
  return sha256(JSON.stringify({
    id: String(row.id || ''),
    path: String(row.path || ''),
    type: String(row.type || ''),
    category: String(row.category || ''),
    sortOrder: Number(row.sortOrder ?? row.sort_order ?? 0),
    title: String(row.title || ''),
    sourceUri: String(row.sourceUri || row.source_uri || ''),
    bodyMarkdown: String(row.bodyMarkdown || row.body_markdown || ''),
    summary: String(row.summary || ''),
    tags: uniqueTags(row.tags || row.tags_json || []),
    status: String(row.status || ''),
    managementMode: String(row.managementMode || row.management_mode || ''),
    claims: Array.isArray(row.claims) ? row.claims : [],
    evidence: Array.isArray(row.evidence) ? row.evidence : [],
    sourceLinks: Array.isArray(row.sourceLinks) ? row.sourceLinks : []
  }));
}

function proposedChangeSetSnapshot(row, tags, claims, evidence, sourceLinks) {
  if (String(row.change_type || '') === 'delete') return null;
  return {
    id: row.target_doc_id || '',
    path: row.target_path,
    type: row.type,
    category: row.category,
    sortOrder: Number(row.sort_order || 0),
    title: row.title,
    bodyMarkdown: row.body_markdown,
    summary: row.summary,
    tags: Array.isArray(tags) ? tags : [],
    managementMode: row.management_mode || 'hybrid',
    claims: Array.isArray(claims) ? claims : [],
    evidence: Array.isArray(evidence) ? evidence : [],
    sourceLinks: Array.isArray(sourceLinks) ? sourceLinks : []
  };
}

function changeSetItemToDocument(db, row) {
  if (!row) return null;
  const tags = parseStoredJson(row.tags_json, []);
  const claims = parseStoredJson(row.claims_json, []);
  const evidence = parseStoredJson(row.evidence_json, []);
  const sourceLinks = parseStoredJson(row.source_links_json, []);
  const primarySource = sourceLinks[0] || {};
  const base = parseStoredJson(row.base_snapshot_json, null);
  const currentDoc = getDocById(db, row.target_doc_id || row.target_path);
  const current = changeSetSnapshot(db, currentDoc);
  const proposed = proposedChangeSetSnapshot(row, tags, claims, evidence, sourceLinks);
  return {
    id: row.id,
    itemId: row.id,
    changeSetId: row.change_set_id,
    position: Number(row.position || 0),
    targetDocId: row.target_doc_id || '',
    targetPath: row.target_path,
    path: row.target_path,
    changeType: row.change_type,
    baseContentHash: row.base_content_hash || '',
    baseRevision: Number(row.base_revision || base?.revision || 0),
    base,
    current,
    proposed,
    title: row.title,
    type: row.type,
    category: row.category,
    sortOrder: Number(row.sort_order || 0),
    summary: row.summary,
    tags: Array.isArray(tags) ? tags : [],
    bodyMarkdown: row.body_markdown,
    claims: Array.isArray(claims) ? claims : [],
    evidence: Array.isArray(evidence) ? evidence : [],
    sourceLinks: Array.isArray(sourceLinks) ? sourceLinks : [],
    sourcePath: String(primarySource.sourcePath || primarySource.source_path || primarySource.rawPath || primarySource.raw_path || ''),
    sourceRevision: Number(primarySource.sourceRevision || primarySource.source_revision || primarySource.rawRevision || primarySource.raw_revision || 0),
    sourceHash: String(primarySource.sourceHash || primarySource.source_hash || primarySource.rawHash || primarySource.raw_hash || ''),
    managementMode: row.management_mode || 'hybrid',
    status: row.status || 'pending',
    error: row.error || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function hydrateWikiChangeSet(db, id) {
  const row = db.prepare('SELECT * FROM wiki_change_sets WHERE id = ?').get(id);
  if (!row) return null;
  const documents = db.prepare(
    'SELECT * FROM wiki_change_set_items WHERE change_set_id = ? ORDER BY position ASC, target_path ASC'
  ).all(row.id).map((item) => changeSetItemToDocument(db, item));
  const coverage = parseStoredJson(row.coverage_json, {}) || {};
  return {
    ...row,
    changeSetId: row.id,
    sourceRawDocId: row.source_raw_doc_id,
    sourcePath: row.source_path,
    sourceRevision: Number(row.source_revision || 0),
    sourceHash: row.source_hash,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    appliedAt: row.applied_at,
    rejectedAt: row.rejected_at,
    reviewNote: row.review_note || '',
    rejectionReason: row.rejection_reason || '',
    coverage,
    items: documents,
    documents,
    document: documents[0] || null
  };
}

function createWikiChangeSetInDb(db, input: any = {}) {
  const documents = changeSetDocumentRows(input).filter(Boolean);
  if (!documents.length) throw new Error('wiki_change_set_documents_required');
  const now = isoNow();
  const id = String(input.changeSetId || input.change_set_id || input.id || randomId('changeset')).trim();
  const sourceRawDocId = String(input.sourceRawDocId || input.source_raw_doc_id || input.rawDocId || input.raw_doc_id || '').trim();
  const sourcePath = String(input.sourcePath || input.source_path || '').trim();
  const sourceRevision = Math.max(0, Number(input.sourceRevision || input.source_revision || 0) || 0);
  const sourceHash = String(input.sourceHash || input.source_hash || '').trim();
  db.prepare(
    `INSERT INTO wiki_change_sets(
      id, title, summary, status, source_raw_doc_id, source_path, source_revision, source_hash,
      provider, model, instruction, coverage_json, review_note, rejection_reason, created_at, updated_at, applied_at, rejected_at
    ) VALUES (
      @id, @title, @summary, 'draft', @source_raw_doc_id, @source_path, @source_revision, @source_hash,
      @provider, @model, @instruction, @coverage_json, @review_note, '', @created_at, @updated_at, '', ''
    )`
  ).run({
    id,
    title: String(input.title || `Wiki change set: ${sourcePath || documents[0]?.targetPath || documents[0]?.path || 'draft'}`),
    summary: String(input.summary || ''),
    source_raw_doc_id: sourceRawDocId,
    source_path: sourcePath,
    source_revision: sourceRevision,
    source_hash: sourceHash,
    provider: String(input.provider || ''),
    model: String(input.model || ''),
    instruction: String(input.instruction || ''),
    coverage_json: JSON.stringify(asObject(input.coverage)),
    review_note: String(input.reviewNote || input.review_note || ''),
    created_at: now,
    updated_at: now
  });
  const insert = db.prepare(
    `INSERT INTO wiki_change_set_items(
      id, change_set_id, position, target_doc_id, target_path, change_type, base_content_hash, base_revision, base_snapshot_json,
      title, type, category, summary, tags_json, body_markdown, claims_json, evidence_json,
      sort_order,
      source_links_json, management_mode, status, error, created_at, updated_at
    ) VALUES (
      @id, @change_set_id, @position, @target_doc_id, @target_path, @change_type, @base_content_hash, @base_revision, @base_snapshot_json,
      @title, @type, @category, @summary, @tags_json, @body_markdown, @claims_json, @evidence_json,
      @sort_order,
      @source_links_json, @management_mode, 'pending', '', @created_at, @updated_at
    )`
  );
  const seenPaths = new Set();
  documents.forEach((document, position) => {
    const targetPath = assertSafeWikiPath(String(document.targetPath || document.target_path || document.path || '').trim());
    if (!targetPath.startsWith('wiki/')) throw new Error(`wiki_change_set_target_must_be_wiki:${targetPath}`);
    if (seenPaths.has(targetPath)) throw new Error(`wiki_change_set_duplicate_target:${targetPath}`);
    seenPaths.add(targetPath);
    const existing = getDocById(db, document.targetDocId || document.target_doc_id || targetPath);
    const baseSnapshot = existing ? changeSetSnapshot(db, existing) : null;
    const requestedType = String(document.changeType || document.change_type || '').trim();
    const changeType = requestedType === 'delete' ? 'delete' : existing ? 'update' : 'create';
    const directSourceLinks = Array.isArray(document.sourceLinks || document.source_links)
      ? (document.sourceLinks || document.source_links)
      : String(document.sourcePath || document.source_path || sourcePath).trim()
        ? [{
            sourcePath: String(document.sourcePath || document.source_path || sourcePath).trim(),
            sourceRevision: Number(document.sourceRevision || document.source_revision || sourceRevision || 1),
            sourceHash: String(document.sourceHash || document.source_hash || sourceHash || '')
          }]
        : [];
    insert.run({
      id: String(document.itemId || document.item_id || randomId('changeitem')),
      change_set_id: id,
      position,
      target_doc_id: String(existing?.id || document.targetDocId || document.target_doc_id || ''),
      target_path: targetPath,
      change_type: changeType,
      base_content_hash: String(document.baseContentHash || document.base_content_hash || existing?.content_hash || ''),
      base_revision: Math.max(0, Number(document.baseRevision || document.base_revision || existing?.revision || 0) || 0),
      base_snapshot_json: JSON.stringify(document.base || document.baseSnapshot || document.base_snapshot || baseSnapshot || {}),
      title: String(document.title || existing?.title || titleFromMarkdown(document.bodyMarkdown || document.body_markdown || '', targetPath)),
      type: String(document.type || existing?.type || (targetPath.startsWith('wiki/sources/') ? 'source_summary' : 'concept')),
      category: String(document.category || existing?.category || document.type || ''),
      sort_order: Math.max(0, Math.floor(Number(document.sortOrder ?? document.sort_order ?? existing?.sort_order ?? 0) || 0)),
      summary: String(document.summary || ''),
      tags_json: JSON.stringify(uniqueTags(document.tags || document.tags_json || [])),
      body_markdown: String(document.bodyMarkdown || document.body_markdown || ''),
      claims_json: JSON.stringify(Array.isArray(document.claims) ? document.claims : []),
      evidence_json: JSON.stringify(Array.isArray(document.evidence) ? document.evidence : []),
      source_links_json: JSON.stringify(directSourceLinks),
      management_mode: managementModeForLayer('wiki', document.managementMode || document.management_mode || existing?.management_mode || 'hybrid'),
      created_at: now,
      updated_at: now
    });
  });
  appendEvent(db, 'change_set_create', '', `Created change set ${id}`, {
    change_set_id: id,
    item_count: documents.length,
    source_path: sourcePath
  });
  return hydrateWikiChangeSet(db, id);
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

function wikiChangeSetConflict(conflictsOrPath, expected = '', actual = '') {
  const conflicts = Array.isArray(conflictsOrPath)
    ? conflictsOrPath
    : [{ path: String(conflictsOrPath || ''), expectedContentHash: expected || '', actualContentHash: actual || '' }];
  const pathValue = String(conflicts[0]?.path || conflicts[0]?.sourcePath || 'unknown');
  const err: any = new Error(`wiki_change_set_conflict:${pathValue}`);
  err.code = 'wiki_change_set_conflict';
  err.conflicts = conflicts;
  return err;
}

function validateChangeSetSourcePrecondition(db, changeSet) {
  const expectedId = String(changeSet.sourceRawDocId || changeSet.source_raw_doc_id || '').trim();
  const expectedPath = String(changeSet.sourcePath || changeSet.source_path || '').trim();
  const expectedRevision = Number(changeSet.sourceRevision || changeSet.source_revision || 0) || 0;
  const expectedHash = String(changeSet.sourceHash || changeSet.source_hash || '').trim();
  if (!expectedId && !expectedPath && !expectedRevision && !expectedHash) return [];
  const byId = expectedId ? getDocById(db, expectedId) : null;
  const byPath = expectedPath ? getDocByPath(db, expectedPath) : null;
  const raw = byId || byPath;
  const mismatch = !raw || raw.layer !== 'raw'
    || (expectedId && raw.id !== expectedId)
    || (expectedPath && raw.path !== expectedPath)
    || (expectedRevision && Number(raw.source_revision || 0) !== expectedRevision)
    || (expectedHash && String(raw.content_hash || '') !== expectedHash)
    || (byId && byPath && byId.id !== byPath.id);
  if (!mismatch) return [];
  return [{
    kind: 'source',
    path: expectedPath || raw?.path || '',
    sourceRawDocId: expectedId,
    expectedSourceRevision: expectedRevision,
    actualSourceRevision: Number(raw?.source_revision || 0),
    expectedSourceHash: expectedHash,
    actualSourceHash: String(raw?.content_hash || ''),
    actualSourceRawDocId: String(raw?.id || ''),
    reason: raw ? 'source_revision_or_identity_changed' : 'source_missing'
  }];
}

function validateChangeSetTargetPreconditions(db, items) {
  const conflicts = [];
  for (const item of items) {
    const existing = getDocById(db, item.targetDocId || item.targetPath);
    if (item.changeType === 'create') {
      if (existing) conflicts.push({
        kind: 'target',
        path: item.targetPath,
        expectedContentHash: '',
        actualContentHash: existing.content_hash,
        expectedRevision: 0,
        actualRevision: Number(existing.revision || 0),
        reason: 'target_already_exists'
      });
      continue;
    }
    if (!existing) {
      conflicts.push({
        kind: 'target',
        path: item.targetPath,
        expectedContentHash: item.baseContentHash || '',
        actualContentHash: '',
        expectedRevision: Number(item.baseRevision || 0),
        actualRevision: 0,
        reason: 'target_missing'
      });
      continue;
    }
    const base = asObject(item.base);
    const current = changeSetSnapshot(db, existing);
    const reasons = [];
    if (item.targetDocId && existing.id !== item.targetDocId) reasons.push('target_identity_changed');
    if (existing.path !== item.targetPath) reasons.push('target_path_changed');
    if (item.baseContentHash && item.baseContentHash !== existing.content_hash) reasons.push('content_hash_changed');
    if (Number(item.baseRevision || 0) && Number(item.baseRevision) !== Number(existing.revision || 0)) reasons.push('revision_changed');
    if (Object.keys(base).length && editableSnapshotHash(base) !== editableSnapshotHash(current)) reasons.push('editable_metadata_changed');
    if (reasons.length) conflicts.push({
      kind: 'target',
      path: item.targetPath,
      expectedContentHash: item.baseContentHash || String(base.contentHash || ''),
      actualContentHash: existing.content_hash,
      expectedRevision: Number(item.baseRevision || base.revision || 0),
      actualRevision: Number(existing.revision || 0),
      reason: reasons.join(',')
    });
  }
  return conflicts;
}

function normalizedEvidenceQuote(value) {
  return normalizeBodyText(String(value || '')).replace(/\s+/g, ' ').trim();
}

function validEvidenceLocator(locator, raw) {
  const value = String(locator || '').trim();
  if (value === 'body') return true;
  const revision = value.match(/^revision[-:# ](\d+)$/i);
  if (revision) return Number(revision[1]) === Number(raw.source_revision || 0);
  if (/^(?:lines?|chars?|pages?|paragraphs?)[-:# =]\d+(?:[-:]\d+)?$/i.test(value)) return true;
  const named = value.match(/^(?:section|heading)[-:# ](.+)$/i);
  if (named) return normalizeBodyText(raw.body_markdown || '').toLowerCase().includes(normalizeBodyText(named[1]).toLowerCase());
  return false;
}

function validateChangeSetEvidence(db, items) {
  const conflicts = [];
  for (const item of items) {
    if (item.changeType === 'delete') continue;
    for (const link of Array.isArray(item.sourceLinks) ? item.sourceLinks : []) {
      const sourcePath = String(link.sourcePath || link.source_path || link.rawPath || link.raw_path || '').trim();
      const expectedRevision = Number(link.sourceRevision || link.source_revision || link.rawRevision || link.raw_revision || 0) || 0;
      const expectedHash = String(link.sourceHash || link.source_hash || link.rawHash || link.raw_hash || '').trim();
      const raw = sourcePath ? getDocByPath(db, sourcePath) : null;
      const reasons = [];
      if (!raw || raw.layer !== 'raw') reasons.push('source_missing');
      if (!expectedRevision || Number(raw?.source_revision || 0) !== expectedRevision) reasons.push('source_revision_mismatch');
      if (!expectedHash || String(raw?.content_hash || '') !== expectedHash) reasons.push('source_hash_mismatch');
      if (reasons.length) conflicts.push({
        kind: 'source_link',
        path: item.targetPath,
        sourcePath,
        expectedSourceRevision: expectedRevision,
        actualSourceRevision: Number(raw?.source_revision || 0),
        expectedSourceHash: expectedHash,
        actualSourceHash: String(raw?.content_hash || ''),
        reason: reasons.join(',')
      });
    }
    for (const evidence of Array.isArray(item.evidence) ? item.evidence : []) {
      const sourcePath = String(evidence.sourcePath || evidence.source_path || '').trim();
      const expectedRevision = Number(evidence.sourceRevision || evidence.source_revision || 0) || 0;
      const expectedHash = String(evidence.sourceHash || evidence.source_hash || '').trim();
      const raw = sourcePath ? getDocByPath(db, sourcePath) : null;
      const quote = String(evidence.quote || evidence.evidenceQuote || evidence.evidence_quote || '').trim();
      const sourceText = String(raw?.body_markdown || '');
      const normalizedSource = normalizedEvidenceQuote(sourceText);
      const normalizedQuote = normalizedEvidenceQuote(quote);
      const reasons = [];
      if (!raw || raw.layer !== 'raw') reasons.push('source_missing');
      if (!expectedRevision || Number(raw?.source_revision || 0) !== expectedRevision) reasons.push('source_revision_mismatch');
      if (!expectedHash || String(raw?.content_hash || '') !== expectedHash) reasons.push('source_hash_mismatch');
      if (!quote || (!sourceText.includes(quote) && (!normalizedQuote || !normalizedSource.includes(normalizedQuote)))) reasons.push('quote_not_in_source');
      if (!raw || !validEvidenceLocator(evidence.locator, raw)) reasons.push('invalid_locator');
      if (reasons.length) conflicts.push({
        kind: 'evidence',
        path: item.targetPath,
        sourcePath,
        claimId: String(evidence.claimId || evidence.claim_id || ''),
        evidenceId: String(evidence.evidenceId || evidence.evidence_id || ''),
        expectedSourceRevision: expectedRevision,
        actualSourceRevision: Number(raw?.source_revision || 0),
        expectedSourceHash: expectedHash,
        actualSourceHash: String(raw?.content_hash || ''),
        reason: reasons.join(',')
      });
    }
  }
  return conflicts;
}

function persistWikiChangeSetConflict(db, id, conflicts) {
  const now = isoNow();
  const tx = db.transaction(() => {
    db.prepare("UPDATE wiki_change_sets SET status = 'conflict', updated_at = ? WHERE id = ?").run(now, id);
    const updateItem = db.prepare("UPDATE wiki_change_set_items SET status = 'conflict', error = ?, updated_at = ? WHERE id = ?");
    const changeSet = hydrateWikiChangeSet(db, id);
    for (const item of changeSet?.items || []) {
      const related = conflicts.filter((conflict) => !conflict.path || conflict.path === item.targetPath || conflict.kind === 'source');
      if (related.length) updateItem.run(JSON.stringify(related), now, item.itemId);
    }
    appendEvent(db, 'change_set_conflict', '', `Change set ${id} is conflicted`, {
      change_set_id: id,
      conflicts
    });
  });
  tx();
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

function revalidateMaterializeCoverageForApply(changeSet, item) {
  const coverage = asObject(changeSet?.coverage);
  if (Number(coverage.version || 0) !== MATERIALIZE_COVERAGE_VERSION) return coverage;
  const units = Array.isArray(coverage.units) ? coverage.units : [];
  const bodyMarkdown = String(item?.bodyMarkdown || '');
  const normalizedBody = normalizeBodyText(bodyMarkdown).toLowerCase();
  const nextUnits = units.map((unit) => {
    const original = asObject(unit);
    if (String(original.status || '') === 'omitted') return { ...original };
    const excerpts = (Array.isArray(original.coveredBy) ? original.coveredBy : [])
      .map((row) => normalizeBodyText(asObject(row).bodyExcerpt || '').toLowerCase())
      .filter(Boolean);
    const sourceText = normalizeBodyText(original.text || '').toLowerCase();
    const literalMissing = (Array.isArray(original.exactLiterals) ? original.exactLiterals : [])
      .filter((literal) => !bodyMarkdown.includes(String(literal)));
    const hasCoverageText = excerpts.some((excerpt) => normalizedBody.includes(excerpt))
      || Boolean(sourceText && normalizedBody.includes(sourceText));
    return {
      ...original,
      literalMissing,
      status: hasCoverageText && !literalMissing.length ? 'covered' : 'missing'
    };
  });
  const coveredCount = nextUnits.filter((unit) => unit.status === 'covered').length;
  const omittedCount = nextUnits.filter((unit) => unit.status === 'omitted').length;
  const missingCount = nextUnits.filter((unit) => unit.status === 'missing').length;
  return {
    ...coverage,
    status: missingCount ? 'incomplete' : omittedCount ? 'omitted' : 'complete',
    sourceUnitCount: nextUnits.length,
    coveredCount,
    omittedCount,
    missingCount,
    coveragePercent: nextUnits.length ? Math.round((coveredCount / nextUnits.length) * 1000) / 10 : 100,
    units: nextUnits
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
  return searchWikiLanceHybrid(dataRoot, input, normalizeConfig(config));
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
      'search:lancedb-hybrid-rrf',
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
  const rows = await searchWikiLanceHybrid(dataRoot, {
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

function assertKbDocPath(value) {
  const docPath = assertSafeWikiPath(value);
  if (docPath !== 'schema.md' && !docPath.startsWith('raw/') && !docPath.startsWith('wiki/')) {
    throw kbZipError('kb_zip_doc_path_unsupported', docPath);
  }
  return docPath;
}

function rowTags(row) {
  return tagsFromRow(row);
}

function kbDocManifest(row) {
  return {
    layer: row.layer,
    type: row.type,
    path: row.path,
    category: row.category,
    sortOrder: Number(row.sort_order || 0),
    title: row.title,
    sourceUri: row.source_uri,
    mimeType: row.mime_type,
    outputFormat: row.output_format,
    summary: row.summary,
    tags: rowTags(row),
    status: row.status,
    managementMode: row.management_mode,
    freshnessStatus: row.freshness_status,
    immutable: Number(row.immutable || 0) ? 1 : 0,
    sourceRevision: Number(row.source_revision || 1),
    revision: Number(row.revision || 1),
    contentHash: row.content_hash,
    ...(row.last_reviewed_at ? { lastReviewedAt: row.last_reviewed_at } : {})
  };
}

function exportKbZip(dataRoot, input: any = {}, config = {}) {
  const zipPath = String(input.zipPath || input.zip_path || '').trim();
  if (!zipPath) throw new Error('zip_path_required');
  if (!input.legacyOnly && require('./knowledge/kbArchiveV3').hasRichContent(openWikiDb(dataRoot, config))) {
    return require('./knowledge/kbArchiveV3').exportArchive(dataRoot, input, config);
  }
  return withDb(dataRoot, config, (db) => {
    const docs = db.prepare(`SELECT d.*, r.last_reviewed_at FROM wiki_docs d
      LEFT JOIN wiki_doc_reviews r ON r.doc_id = d.id
      WHERE d.status != 'archived' AND (d.path = 'schema.md' OR d.path LIKE 'raw/%' OR d.path LIKE 'wiki/%') ORDER BY d.path`).all();
    const docIds = docs.map((doc) => doc.id);
    const manifest: any = {
      schemaVersion: KB_ZIP_SCHEMA_VERSION,
      exportedAt: isoNow(),
      docs: docs.map(kbDocManifest),
      folders: db.prepare("SELECT layer, path, name, sort_order AS sortOrder FROM wiki_folders WHERE path LIKE 'raw/%' OR path LIKE 'wiki/%' ORDER BY path").all(),
      sourceLinks: [],
      claims: [],
      evidence: []
    };
    if (docIds.length) {
      manifest.sourceLinks = db.prepare(
        `SELECT raw_path AS rawPath, raw_revision AS rawRevision, raw_hash AS rawHash,
                wiki_path AS wikiPath, link_type AS linkType
         FROM wiki_source_links
         ORDER BY wiki_path, raw_path`
      ).all();
      manifest.claims = db.prepare(
        `SELECT d.path AS docPath, c.claim_id AS claimId, c.claim_text AS claimText,
                c.claim_type AS claimType, c.confidence, c.status
         FROM wiki_claims c
         JOIN wiki_docs d ON d.id = c.doc_id
         WHERE d.status != 'archived'
         ORDER BY d.path, c.claim_id`
      ).all();
      manifest.evidence = db.prepare(
        `SELECT d.path AS docPath, e.claim_id AS claimId, e.evidence_id AS evidenceId,
                e.source_path AS sourcePath, e.source_revision AS sourceRevision, e.source_hash AS sourceHash,
                e.usage_type AS usageType, e.citation_label AS citationLabel, e.locator,
                e.quote_offset AS quoteOffset, e.quote_length AS quoteLength,
                e.evidence_quote AS evidenceQuote, e.confidence
         FROM wiki_evidence e
         JOIN wiki_docs d ON d.id = e.doc_id
         WHERE d.status != 'archived'
         ORDER BY d.path, e.claim_id, e.evidence_id`
      ).all();
    }
    const entries = [{
      name: 'kb-export.json',
      data: JSON.stringify(manifest, null, 2)
    }];
    for (const doc of docs) {
      entries.push({
        name: assertKbDocPath(doc.path),
        data: doc.body_markdown || ''
      });
    }
    writeZipArchive(zipPath, entries);
    return {
      ok: true,
      zipPath,
      fileCount: entries.length,
      docCount: docs.length,
      rawCount: docs.filter((doc) => doc.layer === 'raw').length,
      wikiCount: docs.filter((doc) => doc.layer === 'wiki').length
    };
  });
}

function parseKbZipManifest(entries) {
  const manifestBuffer = entries.get('kb-export.json');
  if (!manifestBuffer) throw kbZipError('kb_zip_manifest_missing');
  let manifest;
  try {
    manifest = JSON.parse(manifestBuffer.toString('utf8'));
  } catch (err) {
    throw kbZipError('kb_zip_manifest_invalid', String(err?.message || err || 'invalid_json'));
  }
  if (![1, KB_ZIP_SCHEMA_VERSION].includes(Number(manifest?.schemaVersion || 0))) {
    throw kbZipError('kb_zip_schema_unsupported', String(manifest?.schemaVersion || 'missing'));
  }
  if (!Array.isArray(manifest.docs)) throw kbZipError('kb_zip_manifest_invalid', 'docs_required');
  return manifest;
}

function normalizeKbImportConflictPolicy(input: any = {}) {
  const policy = String(input.conflictPolicy || input.conflict_policy || 'overwrite').trim() || 'overwrite';
  if (!new Set(['overwrite', 'skip']).has(policy)) throw new Error(`invalid_kb_import_conflict_policy:${policy}`);
  return policy;
}

function kbManifestDocPath(doc) {
  return assertKbDocPath(String(doc?.path || '').trim());
}

function validateKbZipEntries(entries, manifest) {
  const docPaths = new Set();
  for (const doc of manifest.docs) {
    const docPath = kbManifestDocPath(doc);
    const layer = docPath === 'schema.md' ? 'schema' : docPath.split('/')[0];
    if (String(doc?.layer || '').trim() !== layer) throw kbZipError('kb_zip_doc_layer_invalid', docPath);
    if (docPaths.has(docPath)) throw kbZipError('kb_zip_entry_duplicate', docPath);
    docPaths.add(docPath);
  }
  for (const entryName of entries.keys()) {
    if (entryName === 'kb-export.json') continue;
    const docPath = assertKbDocPath(entryName);
    if (!docPaths.has(docPath)) throw kbZipError('kb_zip_entry_unexpected', docPath);
  }
  for (const docPathValue of docPaths) {
    const docPath = String(docPathValue || '');
    if (!entries.has(docPath)) throw kbZipError('kb_zip_doc_body_missing', docPath);
  }
}

function importKbTags(doc) {
  return Array.isArray(doc?.tags) ? doc.tags : splitTags(doc?.tags || []);
}

function importKbDocInput(doc, bodyMarkdown) {
  const layer = String(doc?.layer || '').trim();
  const pathValue = kbManifestDocPath(doc);
  return {
    layer,
    type: String(doc?.type || (layer === 'raw' ? 'source' : layer === 'schema' ? 'schema' : 'concept')).trim() || (layer === 'raw' ? 'source' : layer === 'schema' ? 'schema' : 'concept'),
    path: pathValue,
    category: String(doc?.category || '').trim(),
    sortOrder: Math.max(0, Math.floor(Number(doc?.sortOrder ?? doc?.sort_order ?? 0) || 0)),
    title: String(doc?.title || titleFromMarkdown(bodyMarkdown, path.basename(pathValue, '.md'))).trim(),
    sourceUri: String(doc?.sourceUri || doc?.source_uri || '').trim(),
    mimeType: String(doc?.mimeType || doc?.mime_type || 'text/markdown').trim() || 'text/markdown',
    outputFormat: String(doc?.outputFormat || doc?.output_format || 'markdown').trim() || 'markdown',
    summary: String(doc?.summary || '').trim(),
    tags: importKbTags(doc),
    status: String(doc?.status || 'active').trim() || 'active',
    managementMode: String(doc?.managementMode || doc?.management_mode || (layer === 'wiki' ? 'hybrid' : layer === 'raw' ? 'source' : 'system')).trim(),
    freshnessStatus: String(doc?.freshnessStatus || doc?.freshness_status || 'current').trim(),
    sourceRevision: Math.max(1, Number(doc?.sourceRevision || doc?.source_revision || 1) || 1),
    revision: Math.max(1, Number(doc?.revision || 1) || 1),
    bodyMarkdown
  };
}

function kbImportDocMatchesExisting(existing, inputDoc, manifestDoc: any = {}) {
  if (!existing) return false;
  const bodyMarkdown = String(inputDoc?.bodyMarkdown || inputDoc?.body_markdown || '');
  const expectedTags = Array.isArray(inputDoc?.tags) ? inputDoc.tags.map((tag) => String(tag || '').trim()).filter(Boolean) : [];
  const existingTags = tagsFromRow(existing);
  const importedSourceRevision = Math.max(
    1,
    Number(manifestDoc?.sourceRevision || manifestDoc?.source_revision || inputDoc?.sourceRevision || 1) || 1
  );
  return (
    existing.body_markdown === bodyMarkdown &&
    existing.content_hash === sha256(bodyMarkdown) &&
    String(existing.type || '') === String(inputDoc?.type || '') &&
    String(existing.category || '') === String(inputDoc?.category || '') &&
    Number(existing.sort_order || 0) === Number(inputDoc?.sortOrder || 0) &&
    String(existing.title || '') === String(inputDoc?.title || '') &&
    String(existing.source_uri || '') === String(inputDoc?.sourceUri || '') &&
    String(existing.mime_type || '') === String(inputDoc?.mimeType || '') &&
    String(existing.output_format || '') === String(inputDoc?.outputFormat || '') &&
    String(existing.summary || '') === String(inputDoc?.summary || '') &&
    String(existing.status || '') === String(inputDoc?.status || '') &&
    String(existing.management_mode || '') === String(inputDoc?.managementMode || '') &&
    String(existing.freshness_status || '') === String(inputDoc?.freshnessStatus || '') &&
    JSON.stringify(existingTags) === JSON.stringify(expectedTags) &&
    importedSourceRevision <= Number(existing.source_revision || 1)
  );
}

function createKbImportStats() {
  return {
    scanned: 0,
    rawImported: 0,
    rawUpdated: 0,
    wikiImported: 0,
    wikiUpdated: 0,
    schemaImported: 0,
    schemaUpdated: 0,
    skipped: 0,
    errors: 0
  };
}

function emitKbImportStatus(onStatus, row: any = {}) {
  if (typeof onStatus !== 'function') return;
  onStatus({ status: 'running', ...row });
}

function assertNotKbImportCanceled(shouldCancel) {
  if (typeof shouldCancel === 'function' && shouldCancel()) {
    const err: any = new Error('job_canceled');
    err.code = 'job_canceled';
    throw err;
  }
}

function importKbFolderRows(db, folders) {
  if (!Array.isArray(folders)) return;
  const now = isoNow();
  const insert = db.prepare(
    `INSERT INTO wiki_folders(id, layer, path, name, sort_order, created_at, updated_at)
     VALUES (@id, @layer, @path, @name, @sort_order, @created_at, @updated_at)
     ON CONFLICT(path) DO UPDATE SET
       name = excluded.name,
       sort_order = excluded.sort_order,
       updated_at = excluded.updated_at`
  );
  for (const folder of folders) {
    const folderPath = normalizeFolderPath(folder?.path || '', folder?.layer || 'wiki');
    if (!folderPath.startsWith('raw/') && !folderPath.startsWith('wiki/')) continue;
    insert.run({
      id: randomId('folder'),
      layer: folderLayerFromPath(folderPath),
      path: folderPath,
      name: String(folder?.name || folderNameFromPath(folderPath)).trim() || folderNameFromPath(folderPath),
      sort_order: Math.max(0, Math.floor(Number(folder?.sortOrder ?? folder?.sort_order ?? 0) || 0)),
      created_at: now,
      updated_at: now
    });
  }
}

function groupedByDocPath(rows) {
  const map = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const docPath = String(row?.docPath || row?.doc_path || row?.wikiPath || row?.wiki_path || '').trim();
    if (!docPath) continue;
    const list = map.get(docPath) || [];
    list.push(row);
    map.set(docPath, list);
  }
  return map;
}

function sourceLinksByWikiPath(rows) {
  const map = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const wikiPath = String(row?.wikiPath || row?.wiki_path || '').trim();
    if (!wikiPath) continue;
    const list = map.get(wikiPath) || [];
    list.push(row);
    map.set(wikiPath, list);
  }
  return map;
}

function normalizeKbClaims(rows) {
  return (Array.isArray(rows) ? rows : []).map((row) => ({
    claimId: String(row?.claimId || row?.claim_id || '').trim(),
    claimText: String(row?.claimText || row?.claim_text || '').trim(),
    claimType: String(row?.claimType || row?.claim_type || 'assertion').trim() || 'assertion',
    confidence: Number(row?.confidence ?? 1),
    status: String(row?.status || 'active').trim() || 'active'
  })).filter((row) => row.claimId && row.claimText);
}

function normalizeKbEvidence(db, rows, rawByPath) {
  return (Array.isArray(rows) ? rows : []).map((row) => {
    const sourcePath = String(row?.sourcePath || row?.source_path || '').trim();
    const raw = rawByPath.get(sourcePath) || getDocByPath(db, sourcePath);
    return {
      claimId: String(row?.claimId || row?.claim_id || '').trim(),
      evidenceId: String(row?.evidenceId || row?.evidence_id || '').trim(),
      sourcePath,
      sourceRevision: Math.max(1, Number(row?.sourceRevision || row?.source_revision || raw?.source_revision || 1) || 1),
      sourceHash: String(row?.sourceHash || row?.source_hash || raw?.content_hash || '').trim(),
      usageType: String(row?.usageType || row?.usage_type || 'evidence').trim() || 'evidence',
      citationLabel: String(row?.citationLabel || row?.citation_label || '').trim(),
      locator: String(row?.locator || '').trim(),
      quoteOffset: Number(row?.quoteOffset ?? row?.quote_offset ?? -1),
      quoteLength: Number(row?.quoteLength ?? row?.quote_length ?? 0),
      evidenceQuote: String(row?.evidenceQuote || row?.evidence_quote || row?.quote || '').trim(),
      confidence: Number(row?.confidence ?? 1)
    };
  }).filter((row) => row.claimId && row.evidenceId);
}

function restoreSourceLinksForDoc(db, doc, rows, rawByPath) {
  if (!doc || doc.layer !== 'wiki' || !Array.isArray(rows)) return;
  const now = isoNow();
  db.prepare('DELETE FROM wiki_source_links WHERE wiki_doc_id = ?').run(doc.id);
  if (rows.length === 0) return;
  const insert = db.prepare(
    `INSERT INTO wiki_source_links(
      id, raw_doc_id, raw_path, raw_revision, raw_hash, wiki_doc_id, wiki_path, link_type, created_at, updated_at
    ) VALUES (
      @id, @raw_doc_id, @raw_path, @raw_revision, @raw_hash, @wiki_doc_id, @wiki_path, @link_type, @created_at, @updated_at
    )
    ON CONFLICT(raw_path, wiki_doc_id) DO UPDATE SET
      raw_doc_id = excluded.raw_doc_id,
      raw_revision = excluded.raw_revision,
      raw_hash = excluded.raw_hash,
      wiki_path = excluded.wiki_path,
      link_type = excluded.link_type,
      updated_at = excluded.updated_at`
  );
  for (const row of rows) {
    const rawPath = String(row?.rawPath || row?.raw_path || row?.sourcePath || row?.source_path || '').trim();
    if (!rawPath) continue;
    const raw = rawByPath.get(rawPath) || getDocByPath(db, rawPath);
    insert.run({
      id: randomId('src'),
      raw_doc_id: raw?.id || '',
      raw_path: rawPath,
      raw_revision: Math.max(1, Number(row?.rawRevision || row?.raw_revision || row?.sourceRevision || row?.source_revision || raw?.source_revision || 1) || 1),
      raw_hash: String(row?.rawHash || row?.raw_hash || row?.sourceHash || row?.source_hash || raw?.content_hash || ''),
      wiki_doc_id: doc.id,
      wiki_path: doc.path,
      link_type: String(row?.linkType || row?.link_type || 'source').trim() || 'source',
      created_at: now,
      updated_at: now
    });
  }
}

function docsForKbLayer(manifest, layer) {
  return manifest.docs.filter((doc) => String(doc?.layer || '').trim() === layer);
}

function importKbZip(dataRoot, input: any = {}, config = {}) {
  const zipPath = String(input.zipPath || input.zip_path || '').trim();
  if (!zipPath) throw new Error('zip_path_required');
  if (require('./knowledge/kbArchiveV3').isV3Archive(zipPath)) {
    return require('./knowledge/kbArchiveV3').importArchive(dataRoot, input, config);
  }
  return importV2KbZip(dataRoot, zipPath, input, config);
}

function importV2KbZip(dataRoot, zipPath, input, config) {
  const conflictPolicy = normalizeKbImportConflictPolicy(input);
  const shouldCancel = typeof input.shouldCancel === 'function' ? input.shouldCancel : null;
  const onStatus = typeof input.onStatus === 'function' ? input.onStatus : null;
  // Restore stored bodies in full, independent of the current authoring limits.
  const entries = readZipArchive(zipPath, { shouldCancel, maxExpandedBytes: input.maxExpandedBytes });
  const manifest = parseKbZipManifest(entries);
  validateKbZipEntries(entries, manifest);
  const stats = createKbImportStats();
  stats.scanned = manifest.docs.length;
  emitKbImportStatus(onStatus, {
    phase: 'importing',
    progress: { current: 0, total: stats.scanned, unit: 'docs' },
    stats
  });
  const cfg = normalizeConfig(config);
  const searchProjectionEnabled = shouldScheduleSearchProjectionForConfig(cfg);
  const importedPaths = [];
  const out = withDb(dataRoot, cfg, (db) => {
    if (input.previewOnly) return require('./knowledge/archivePreview').previewDocuments(manifest.docs,docPath=>getDocByPath(db,docPath));
    const tx = db.transaction(() => {
      assertNotKbImportCanceled(shouldCancel);
      importKbFolderRows(db, conflictPolicy === 'skip' && Array.isArray(manifest.folders) ? manifest.folders.filter((folder) => {
        const folderPath = normalizeFolderPath(folder?.path || '', folder?.layer || 'wiki');
        return !db.prepare('SELECT 1 FROM wiki_folders WHERE path = ?').get(folderPath);
      }) : manifest.folders);
      const rawByPath = new Map();
      let current = 0;
      for (const doc of docsForKbLayer(manifest, 'schema')) {
        assertNotKbImportCanceled(shouldCancel);
        current += 1;
        const docPath = kbManifestDocPath(doc);
        const bodyMarkdown = entries.get(docPath).toString('utf8');
        const inputDoc = importKbDocInput(doc, bodyMarkdown);
        const existing = getDocByPath(db, docPath);
        let row;
        if (existing) {
          if (existing.layer !== 'schema') throw kbZipError('kb_zip_layer_conflict', docPath);
          if (conflictPolicy === 'skip') {
            stats.skipped += 1;
            row = existing;
          } else {
            row = updateDocRow(db, existing.id, inputDoc, {
              searchProjectionEnabled: false,
              changeSummary: 'KB ZIP schema import',
              revisionOrigin: 'import'
            });
            stats.schemaUpdated += 1;
          }
        } else {
          row = insertDocRow(db, inputDoc, {
            searchProjectionEnabled: false,
            changeSummary: 'KB ZIP schema import',
            revisionOrigin: 'import'
          });
          stats.schemaImported += 1;
        }
        importedPaths.push(row.path);
        emitKbImportStatus(onStatus, {
          phase: 'importing',
          progress: { current, total: stats.scanned, unit: 'docs' },
          stats,
          meta: { current_path: row.path }
        });
      }
      for (const doc of docsForKbLayer(manifest, 'raw')) {
        assertNotKbImportCanceled(shouldCancel);
        current += 1;
        const docPath = kbManifestDocPath(doc);
        const bodyMarkdown = entries.get(docPath).toString('utf8');
        const inputDoc = importKbDocInput(doc, bodyMarkdown);
        const existing = getDocByPath(db, docPath);
        let row;
        if (existing) {
          if (existing.layer !== 'raw') throw kbZipError('kb_zip_layer_conflict', docPath);
          if (conflictPolicy === 'skip') {
            stats.skipped += 1;
            row = existing;
          } else if (kbImportDocMatchesExisting(existing, inputDoc, doc)) {
            stats.skipped += 1;
            row = existing;
          } else {
            row = updateDocRow(db, existing.id, {
              ...inputDoc,
              sourceRevision: Math.max(
                Number(existing.source_revision || 1) + 1,
                Number(doc?.sourceRevision || doc?.source_revision || 1)
              ),
              managementMode: 'source'
            }, {
              allowRawUpdate: true,
              searchProjectionEnabled: false,
              changeSummary: 'KB ZIP import',
              revisionOrigin: 'import'
            });
            stats.rawUpdated += 1;
          }
        } else {
          row = insertDocRow(db, {
            ...inputDoc,
            immutable: 1,
            sourceRevision: Math.max(1, Number(doc?.sourceRevision || doc?.source_revision || 1) || 1)
          }, { searchProjectionEnabled: false, changeSummary: 'KB ZIP import', revisionOrigin: 'import' });
          stats.rawImported += 1;
        }
        rawByPath.set(row.path, row);
        importedPaths.push(row.path);
        emitKbImportStatus(onStatus, {
          phase: 'importing',
          progress: { current, total: stats.scanned, unit: 'docs' },
          stats,
          meta: { current_path: row.path }
        });
      }

      const claimsByPath = groupedByDocPath(manifest.claims);
      const evidenceByPath = groupedByDocPath(manifest.evidence);
      const sourceLinksByPath = sourceLinksByWikiPath(manifest.sourceLinks);
      for (const doc of docsForKbLayer(manifest, 'wiki')) {
        assertNotKbImportCanceled(shouldCancel);
        current += 1;
        const docPath = kbManifestDocPath(doc);
        const bodyMarkdown = entries.get(docPath).toString('utf8');
        const inputDoc = importKbDocInput(doc, bodyMarkdown);
        const claims = normalizeKbClaims(claimsByPath.get(docPath));
        const evidence = normalizeKbEvidence(db, evidenceByPath.get(docPath), rawByPath);
        const existing = getDocByPath(db, docPath);
        let row;
        let preserveExistingRelations = false;
        if (existing) {
          if (existing.layer !== 'wiki') throw kbZipError('kb_zip_layer_conflict', docPath);
          if (conflictPolicy === 'skip') {
            stats.skipped += 1;
            row = existing;
            preserveExistingRelations = true;
          } else {
            row = updateDocRow(db, existing.id, {
              ...inputDoc,
              claims,
              evidence
            }, { searchProjectionEnabled, changeSummary: 'KB ZIP import', revisionOrigin: 'import' });
            stats.wikiUpdated += 1;
          }
        } else {
          row = insertDocRow(db, {
            ...inputDoc,
            claims,
            evidence
          }, { searchProjectionEnabled, changeSummary: 'KB ZIP import', revisionOrigin: 'import' });
          stats.wikiImported += 1;
        }
        if (!preserveExistingRelations) {
          restoreSourceLinksForDoc(db, row, sourceLinksByPath.get(docPath) || [], rawByPath);
          db.prepare('DELETE FROM wiki_doc_reviews WHERE doc_id = ?').run(row.id);
          if (doc.lastReviewedAt !== undefined) {
            if (typeof doc.lastReviewedAt !== 'string' || doc.lastReviewedAt.length > 32 || !Number.isFinite(Date.parse(doc.lastReviewedAt))) {
              throw kbZipError('kb_zip_invalid_review_date', docPath);
            }
            db.prepare('INSERT INTO wiki_doc_reviews(doc_id, last_reviewed_at) VALUES (?, ?)')
              .run(row.id, new Date(doc.lastReviewedAt).toISOString());
          }
        }
        importedPaths.push(row.path);
        emitKbImportStatus(onStatus, {
          phase: 'importing',
          progress: { current, total: stats.scanned, unit: 'docs' },
          stats,
          meta: { current_path: row.path }
        });
      }
      appendLog(db, 'kb_zip_import', 'wiki/kb-import.md', [
        `Imported KB ZIP ${path.basename(zipPath)}.`,
        `Raw created ${stats.rawImported}, raw updated ${stats.rawUpdated}, wiki created ${stats.wikiImported}, wiki updated ${stats.wikiUpdated}, skipped ${stats.skipped}.`
      ]);
      rebuildWikiIndex(db);
      assertNotKbImportCanceled(shouldCancel);
      return { ok: true, zipPath, importedPaths, stats };
    });
    return conflictPolicy === 'skip' ? tx.immediate() : tx();
  });
  scheduleSearchProjectionDrain(dataRoot, { limit: Math.max(100, stats.wikiImported + stats.wikiUpdated + 1), delayMs: 25 }, cfg);
  return out;
}

function pendingSearchIndexSyncCount(db) {
  try {
    return Number(db.prepare('SELECT COUNT(*) AS n FROM search_index_sync_queue').get().n || 0);
  } catch {
    return 0;
  }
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
  const lanceDb = await openWikiSearchDb(dataRoot, { create: false });
  if (!lanceDb) return false;
  const tableNames = await lanceDb.tableNames();
  const names = wikiSearchTableNames(generation, config);
  return [names.chunks, names.vectors, names.edges, names.heads]
    .every((tableName) => tableNames.includes(tableName));
}

function searchProjectionSnapshots(db, queueRows) {
  const rows = Array.isArray(queueRows) ? queueRows : [];
  const docIds = [...new Set(rows
    .map((row) => String(row?.doc?.id || row?.doc_id || row?.queue?.doc_id || ''))
    .filter(Boolean))];
  if (!docIds.length) return [];
  const marks = docIds.map(() => '?').join(', ');
  const links = db.prepare(
    `SELECT
       l.id, l.from_doc_id,
       COALESCE(NULLIF(l.to_doc_id, ''), target.id, '') AS to_doc_id,
       l.target_path, l.link_text, l.link_type, l.confidence, l.created_at,
       COALESCE(target.revision, 0) AS to_revision
     FROM wiki_links l
     LEFT JOIN wiki_docs target
       ON target.id = l.to_doc_id
       OR (l.to_doc_id = '' AND target.path = l.target_path AND target.status = 'active')
     WHERE l.from_doc_id IN (${marks})`
  ).all(...docIds);
  const sourceLinks = db.prepare(
    `SELECT * FROM wiki_source_links WHERE wiki_doc_id IN (${marks})`
  ).all(...docIds);
  const linksByDoc = new Map();
  const sourceByDoc = new Map();
  for (const row of links) {
    const key = String(row.from_doc_id || '');
    if (!linksByDoc.has(key)) linksByDoc.set(key, []);
    linksByDoc.get(key).push(row);
  }
  for (const row of sourceLinks) {
    const key = String(row.wiki_doc_id || '');
    if (!sourceByDoc.has(key)) sourceByDoc.set(key, []);
    sourceByDoc.get(key).push(row);
  }
  return rows.filter((row) => row.doc).map((row) => ({
    queue: row.queue,
    doc: row.doc,
    links: linksByDoc.get(String(row.doc.id || '')) || [],
    sourceLinks: sourceByDoc.get(String(row.doc.id || '')) || []
  }));
}

function readSearchIndexQueueBatch(db, limit = 100, preferDocId = '') {
  const rows = db.prepare(
    `SELECT q.id AS queue_id, q.doc_id AS queue_doc_id, q.op AS queue_op,
            q.target_revision, q.target_content_hash, q.target_path, q.target_layer,
            q.required_mask, q.attempts, q.last_error, q.created_at AS queue_created_at,
            q.updated_at AS queue_updated_at, d.*
     FROM search_index_sync_queue q
     LEFT JOIN wiki_docs d ON d.id = q.doc_id
     ORDER BY CASE WHEN (q.required_mask & ${WIKI_SEARCH_PRIMARY_MASK}) != 0 THEN 0 ELSE 1 END,
              CASE WHEN q.doc_id = ? THEN 0 ELSE 1 END,
              q.created_at, q.id
     LIMIT ?`
  ).all(
    String(preferDocId || '').trim(),
    Math.max(1, Math.min(1000, Number(limit || 100)))
  );
  return rows.map((row) => {
    const {
      queue_id, queue_doc_id, queue_op, target_revision, target_content_hash,
      target_path, target_layer, required_mask, attempts, last_error,
      queue_created_at, queue_updated_at, ...doc
    } = row;
    return {
      queue: {
        id: String(queue_id || ''),
        doc_id: String(queue_doc_id || ''),
        op: String(queue_op || 'upsert'),
        target_revision: Number(target_revision || 0),
        target_content_hash: String(target_content_hash || ''),
        target_path: String(target_path || ''),
        target_layer: String(target_layer || ''),
        required_mask: Number(required_mask || 0),
        attempts: Number(attempts || 0),
        last_error: String(last_error || ''),
        created_at: String(queue_created_at || ''),
        updated_at: String(queue_updated_at || '')
      },
      doc: String(doc.id || '').trim() ? doc : null
    };
  });
}

function markSearchProjectionSuccess(db, item, generation, result: any = {}, completedMask = WIKI_SEARCH_ALL_MASK) {
  const currentQueue = db.prepare('SELECT * FROM search_index_sync_queue WHERE id = ?').get(item.queue.id);
  const currentDoc = item.doc ? db.prepare('SELECT * FROM wiki_docs WHERE id = ?').get(item.doc.id) : null;
  const queueMatches = currentQueue && String(currentQueue.updated_at || '') === String(item.queue.updated_at || '');
  const docMatches = !item.doc || Boolean(
    currentDoc &&
    Number(currentDoc.revision || 0) === Number(item.doc.revision || 0) &&
    String(currentDoc.content_hash || '') === String(item.doc.content_hash || '')
  );
  if (!queueMatches || !docMatches) return false;
  const appliedMask = Math.max(0, Number(completedMask || 0)) & Math.max(0, Number(currentQueue.required_mask || 0));
  const remainingMask = Math.max(0, Number(currentQueue.required_mask || 0)) & ~appliedMask;
  if (remainingMask === 0) {
    db.prepare('DELETE FROM search_index_sync_queue WHERE id = ? AND updated_at = ?').run(item.queue.id, item.queue.updated_at);
  } else {
    db.prepare(
      `UPDATE search_index_sync_queue
       SET required_mask = ?, attempts = 0, last_error = '', updated_at = ?
       WHERE id = ? AND updated_at = ?`
    ).run(remainingMask, isoNow(), item.queue.id, item.queue.updated_at);
  }
  if (item.doc) {
    db.prepare(
      `INSERT INTO wiki_search_doc_state(
         doc_id, target_revision, target_hash, target_generation,
         lexical_status, vector_status, graph_status, head_status,
         indexed_revision, indexed_hash, last_error, updated_at
       ) VALUES (?, ?, ?, 0, 'pending', 'pending', 'pending', 'pending', 0, '', '', ?)
       ON CONFLICT(doc_id) DO NOTHING`
    ).run(
      item.doc.id, item.doc.revision, item.doc.content_hash, isoNow()
    );
    const updates = ['target_revision = ?', 'target_hash = ?', 'target_generation = ?', "last_error = ''", 'updated_at = ?'];
    const values: any[] = [item.doc.revision, item.doc.content_hash, generation, isoNow()];
    if (appliedMask & WIKI_SEARCH_CHANNEL_MASK.lexical) updates.push("lexical_status = 'synced'");
    if (appliedMask & WIKI_SEARCH_CHANNEL_MASK.vector) {
      updates.push(`vector_status = '${result.vectorSkipped ? 'skipped' : 'synced'}'`);
    }
    if (appliedMask & WIKI_SEARCH_CHANNEL_MASK.graph) updates.push("graph_status = 'synced'");
    if (appliedMask & WIKI_SEARCH_CHANNEL_MASK.head) {
      updates.push("head_status = 'synced'", 'indexed_revision = ?', 'indexed_hash = ?');
      values.push(item.doc.revision, item.doc.content_hash);
    }
    values.push(item.doc.id);
    db.prepare(`UPDATE wiki_search_doc_state SET ${updates.join(', ')} WHERE doc_id = ?`).run(...values);
  } else {
    db.prepare('DELETE FROM wiki_search_doc_state WHERE doc_id = ?').run(item.queue.doc_id);
  }
  return true;
}

function markSearchProjectionFailure(db, item, error, failedMask = WIKI_SEARCH_ALL_MASK) {
  const vectorOnly = (Number(failedMask || 0) & WIKI_SEARCH_CHANNEL_MASK.vector) !== 0 &&
    (Number(failedMask || 0) & WIKI_SEARCH_PRIMARY_MASK) === 0;
  const message = String(error?.error || error?.message || error || 'wiki_search_projection_failed').slice(0, 1000);
  db.prepare(
    `UPDATE search_index_sync_queue
     SET attempts = attempts + 1, last_error = ?, updated_at = ?
     WHERE id = ? AND updated_at = ?`
  ).run(message, isoNow(), item.queue.id, item.queue.updated_at);
  db.prepare(vectorOnly
    ? `UPDATE wiki_search_doc_state
       SET last_error = ?, lexical_status = 'synced', vector_status = 'failed',
           graph_status = 'synced', head_status = 'synced', updated_at = ?
       WHERE doc_id = ?`
    : `UPDATE wiki_search_doc_state
       SET last_error = ?, lexical_status = 'failed', graph_status = 'failed', head_status = 'failed', updated_at = ?
       WHERE doc_id = ?`
  ).run(message, isoNow(), item.queue.doc_id);
  return message;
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
  if (!manifest || state.requiresFullRebuild || Number(state.activeGeneration || 0) <= 0) {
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

function wikiStats(dataRoot, config: any = {}) {
  const cfg = normalizeConfig(config);
  return withDb(dataRoot, cfg, (db) => {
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
    return {
      byLayer,
      byType,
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
  });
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
