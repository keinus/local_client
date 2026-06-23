const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { pathToFileURL } = require('node:url');
const {
  upsertWikiVectorDocs,
  deleteWikiVectorDocs,
  resetWikiVectorIndex,
  wikiVectorTableExists,
  getWikiVectorSupportStatus,
  isWikiEmbeddingEnabled,
  searchWikiVectorDocs
} = require('./wikiVectorStore');
const { rerankWikiDocs, isWikiRerankEnabled, DEFAULT_RERANK_MODEL } = require('./wikiReranker');
const { runPagedText } = require('./llmClient');
const { auditCitations } = require('./citationAudit');
const { formatPrompt } = require('./promptResources');
const { appDbPath, getAppDb, registerAppDbInitializer } = require('./sqliteDb');

const DEFAULT_WIKI_CONFIG = Object.freeze({
  databaseFile: 'llm_wiki.sqlite',
  maxRawSourceChars: 40000,
  maxWikiPageChars: 40000,
  queryMaxPages: 8,
  bm25Limit: 20,
  semanticLimit: 20,
  semanticSearchEnabled: true,
  semanticScoreThreshold: 0.7,
  embeddingProvider: 'local_transformers',
  embeddingModel: 'intfloat/multilingual-e5-small',
  embeddingDimensions: 384,
  embeddingDevice: 'auto',
  embeddingDtype: 'q8',
  embeddingBaseUrl: '',
  embeddingTokenEnv: 'UPSTREAM_BEARER_TOKEN',
  embeddingTimeoutMs: 60000,
  queryRawFallback: true,
  rawSourceEditMode: 'replace_row',
  writeQueryAnswers: 'manual',
  defaultQueryOutputFormat: 'markdown',
  vectorSyncMode: 'manual',
  vectorSyncBatchSize: 64,
  rerankProvider: 'local_transformers',
  rerankModel: DEFAULT_RERANK_MODEL,
  rerankCandidateLimit: 24,
  rerankBatchSize: 8,
  rerankMaxLength: 512,
  rerankTimeoutMs: 20000,
  rerankScoreWeight: 0.8,
  rerankAllowRemoteModels: false,
  rerankDtype: 'q8'
});

const WIKI_FTS_TOKENCHARS = '_-.:/@#%+~$';
const WIKI_DOCS_FTS_SQL = `
CREATE VIRTUAL TABLE IF NOT EXISTS wiki_docs_fts USING fts5(
  doc_id UNINDEXED,
  title,
  summary,
  body_text,
  body_markdown,
  tags_text,
  tokenize = "unicode61 tokenchars '${WIKI_FTS_TOKENCHARS}' remove_diacritics 2"
)`;
const WIKI_DOCS_TRIGRAM_FTS_SQL = `
CREATE VIRTUAL TABLE IF NOT EXISTS wiki_docs_trigram_fts USING fts5(
  doc_id UNINDEXED,
  body_markdown,
  tokenize = "trigram"
)`;
const FTS_REBUILD_BATCH_SIZE = 500;
const DEFERRED_FTS_REBUILD_BATCH_SIZE = 100;
const DEFERRED_FTS_REBUILD_DELAY_MS = 1000;
const LOCAL_TRANSFORMERS_VECTOR_SYNC_BATCH_MAX = 4;
const LOCAL_TRANSFORMERS_WEBGPU_VECTOR_SYNC_BATCH_MAX = 8;
const KB_ZIP_SCHEMA_VERSION = 1;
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
  'immutable',
  'content_hash',
  'source_revision',
  'vector_hash',
  'vector_status',
  'vector_updated_at',
  'vector_indexed_revision',
  'revision',
  'created_at',
  'updated_at'
];
const WIKI_LIST_DOCS_METADATA_COLUMNS = WIKI_LIST_DOCS_METADATA_COLUMN_NAMES.join(', ');
const WIKI_LIST_DOCS_METADATA_SELECT = WIKI_LIST_DOCS_METADATA_COLUMN_NAMES.map((column) => `d.${column}`).join(', ');

const MATERIALIZE_MIN_TIMEOUT_MS = 120000;
const MATERIALIZE_DEFAULT_MAX_WIKI_PAGE_CHARS = 200000;
function isoNow() {
  return new Date().toISOString();
}

function randomId(prefix) {
  return `${prefix}_${crypto.randomUUID()}`;
}

function sha256(text) {
  return crypto.createHash('sha256').update(String(text || '')).digest('hex');
}

const zipCrcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xFFFFFFFF;
  for (const byte of buffer) c = zipCrcTable[(c ^ byte) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function asObject(value): any {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function normalizeConfig(config: any = {}) {
  return { ...DEFAULT_WIKI_CONFIG, ...(asObject(config.wiki || config)) };
}

function maxWikiPageChars(cfg, options: any = {}) {
  const configured = Number(cfg.maxWikiPageChars || DEFAULT_WIKI_CONFIG.maxWikiPageChars);
  const base = Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_WIKI_CONFIG.maxWikiPageChars;
  if (!options.materialize) return base;
  return Math.max(base, MATERIALIZE_DEFAULT_MAX_WIKI_PAGE_CHARS);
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
  const prefixed = clean.startsWith('raw/') || clean.startsWith('wiki/')
    ? clean
    : `${String(layer || 'wiki') === 'raw' ? 'raw' : 'wiki'}/${clean}`;
  assertSafeWikiPath(`${prefixed}/__folder__.md`);
  return prefixed;
}

function folderNameFromPath(folderPath) {
  const parts = String(folderPath || '').split('/').filter(Boolean);
  return parts[parts.length - 1] || folderPath;
}

function folderLayerFromPath(folderPath) {
  const first = String(folderPath || '').split('/').filter(Boolean)[0] || '';
  return first === 'raw' ? 'raw' : 'wiki';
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
    immutable: Number(input.immutable || 0) ? 1 : 0,
    content_hash: sha256(bodyMarkdown),
    source_revision: Math.max(1, Number(input.source_revision || input.sourceRevision || 1) || 1),
    vector_hash: String(input.vector_hash || ''),
    vector_status: String(input.vector_status || (layer === 'wiki' ? 'pending' : 'skipped')),
    vector_updated_at: String(input.vector_updated_at || ''),
    vector_indexed_revision: Math.max(0, Number(input.vector_indexed_revision ?? input.vectorIndexedRevision ?? 0) || 0),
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
  immutable INTEGER NOT NULL DEFAULT 0,
  content_hash TEXT NOT NULL,
  source_revision INTEGER NOT NULL DEFAULT 1,
  vector_hash TEXT NOT NULL DEFAULT '',
  vector_status TEXT NOT NULL DEFAULT 'pending',
  vector_updated_at TEXT NOT NULL DEFAULT '',
  vector_indexed_revision INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
${WIKI_DOCS_FTS_SQL};
${WIKI_DOCS_TRIGRAM_FTS_SQL};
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
  owner_doc_id TEXT,
  path TEXT NOT NULL UNIQUE,
  source_uri TEXT NOT NULL DEFAULT '',
  mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  role TEXT NOT NULL DEFAULT 'attachment',
  byte_size INTEGER NOT NULL DEFAULT 0,
  content_hash TEXT NOT NULL DEFAULT '',
  local_path TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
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
CREATE TABLE IF NOT EXISTS wiki_revisions (
  id TEXT PRIMARY KEY,
  doc_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  body_markdown TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  change_summary TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS vector_sync_queue (
  id TEXT PRIMARY KEY,
  doc_id TEXT NOT NULL,
  op TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_wiki_docs_layer_type ON wiki_docs(layer, type);
CREATE INDEX IF NOT EXISTS idx_wiki_docs_path ON wiki_docs(path);
CREATE INDEX IF NOT EXISTS idx_wiki_docs_tree ON wiki_docs(layer, status, path);
CREATE INDEX IF NOT EXISTS idx_wiki_links_from ON wiki_links(from_doc_id);
CREATE INDEX IF NOT EXISTS idx_wiki_links_target ON wiki_links(target_path);
CREATE INDEX IF NOT EXISTS idx_wiki_evidence_source ON wiki_evidence(source_path, source_revision);
CREATE INDEX IF NOT EXISTS idx_wiki_source_links_raw ON wiki_source_links(raw_path);
CREATE INDEX IF NOT EXISTS idx_wiki_source_links_wiki ON wiki_source_links(wiki_doc_id);
CREATE INDEX IF NOT EXISTS idx_wiki_folders_layer_path ON wiki_folders(layer, path);
`;
}

function dedupeVectorSyncQueue(db) {
  const duplicates = db.prepare(
    `SELECT doc_id
     FROM vector_sync_queue
     GROUP BY doc_id
     HAVING COUNT(*) > 1`
  ).all();
  if (!duplicates.length) return;

  const selectRows = db.prepare('SELECT * FROM vector_sync_queue WHERE doc_id = ? ORDER BY created_at ASC, updated_at ASC');
  const deleteRows = db.prepare('DELETE FROM vector_sync_queue WHERE doc_id = ?');
  const insertRow = db.prepare(
    `INSERT INTO vector_sync_queue(id, doc_id, op, attempts, last_error, created_at, updated_at)
     VALUES (@id, @doc_id, @op, @attempts, @last_error, @created_at, @updated_at)`
  );

  for (const item of duplicates) {
    const rows = selectRows.all(item.doc_id);
    if (!rows.length) continue;
    const createdAt = rows.reduce((min, row) => String(row.created_at || '') < min ? String(row.created_at || '') : min, String(rows[0].created_at || isoNow()));
    const updatedAt = rows.reduce((max, row) => String(row.updated_at || '') > max ? String(row.updated_at || '') : max, String(rows[0].updated_at || isoNow()));
    const lastErrorRow = [...rows].reverse().find((row) => String(row.last_error || '').trim());
    deleteRows.run(item.doc_id);
    insertRow.run({
      id: randomId('vsq'),
      doc_id: item.doc_id,
      op: rows.some((row) => row.op === 'delete') ? 'delete' : 'upsert',
      attempts: Math.max(0, ...rows.map((row) => Number(row.attempts || 0))),
      last_error: String(lastErrorRow?.last_error || '').slice(0, 1000),
      created_at: createdAt || isoNow(),
      updated_at: updatedAt || isoNow()
    });
  }
}

function ensureVectorSyncQueueIndexes(db) {
  dedupeVectorSyncQueue(db);
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_vector_sync_queue_doc_id ON vector_sync_queue(doc_id)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_vector_sync_queue_updated ON vector_sync_queue(updated_at)');
}

function initSchema(db, options: any = {}) {
  db.exec(createSchemaSql());
  ensureVectorSyncQueueIndexes(db);
  db.exec('DROP TABLE IF EXISTS wiki_draft_changes; DROP TABLE IF EXISTS wiki_draft_sets; DROP TABLE IF EXISTS wiki_lint_findings;');
  ensureWikiDocColumn(db, 'category', "TEXT NOT NULL DEFAULT ''");
  ensureWikiDocColumn(db, 'sort_order', 'INTEGER NOT NULL DEFAULT 0');
  ensureWikiDocColumn(db, 'vector_indexed_revision', 'INTEGER NOT NULL DEFAULT 0');
  ensureWikiSearchTables(db, {
    deferRebuild: true,
    filePath: options.filePath
  });
  const overview = getDocByPath(db, 'wiki/overview.md');
  if (overview) deleteDocRow(db, overview.id, true, { vectorSyncEnabled: false });
  const indexDoc = getDocByPath(db, 'index.md');
  if (indexDoc) deleteDocRow(db, indexDoc.id, true, { vectorSyncEnabled: false });
  db.prepare(
    `UPDATE wiki_docs
     SET type = CASE WHEN path LIKE 'wiki/sources/%' THEN 'source_summary' ELSE 'concept' END,
         category = CASE
           WHEN category IN ('', 'page') THEN CASE WHEN path LIKE 'wiki/sources/%' THEN 'source_summary' ELSE 'concept' END
           ELSE category
         END
     WHERE type = 'page'`
  ).run();
  db.exec('CREATE INDEX IF NOT EXISTS idx_wiki_docs_sidebar ON wiki_docs(layer, category, sort_order, path)');
}

function initWikiSchema(db, options: any = {}) {
  initSchema(db, options);
}

registerAppDbInitializer('wiki', initWikiSchema);

const pendingSearchRebuilds = new Map();

function searchRebuildKey(filePath) {
  const value = String(filePath || '').trim();
  return value ? path.resolve(value) : '';
}

function markSearchRebuildPending(filePath, reasons = [], meta: any = {}) {
  const key = searchRebuildKey(filePath);
  if (!key) return false;
  const existing = pendingSearchRebuilds.get(key) || {};
  const nextReasons = [
    ...new Set([
      ...(Array.isArray(existing.reasons) ? existing.reasons : []),
      ...(Array.isArray(reasons) ? reasons : [reasons]).map((reason) => String(reason || '').trim()).filter(Boolean)
    ])
  ];
  pendingSearchRebuilds.set(key, {
    ...existing,
    key,
    filePath: key,
    pending: true,
    reasons: nextReasons,
    meta: { ...(existing.meta || {}), ...(meta || {}) },
    updatedAt: isoNow()
  });
  return true;
}

function wikiSearchIndexStatus(dataRoot, config: any = {}) {
  const key = searchRebuildKey(wikiDbPath(dataRoot, config));
  const pending = key ? pendingSearchRebuilds.get(key) : null;
  return {
    pending: Boolean(pending),
    scheduled: Boolean(pending?.timer),
    running: Boolean(pending?.running),
    reasons: Array.isArray(pending?.reasons) ? pending.reasons : [],
    error: String(pending?.lastError || ''),
    updatedAt: String(pending?.updatedAt || '')
  };
}

function delay(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, Math.max(0, Number(ms || 0) || 0));
  });
}

function sqliteTableSql(db, tableName) {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(tableName);
  return String(row?.sql || '');
}

function ftsRowCount(db, tableName) {
  try {
    return Number(db.prepare(`SELECT COUNT(*) AS n FROM ${tableName}`).get().n || 0);
  } catch {
    return -1;
  }
}

function ensureWikiSearchTables(db, options: any = {}) {
  const ftsSql = sqliteTableSql(db, 'wiki_docs_fts');
  let rebuild = false;
  const reasons = [];
  if (!ftsSql || !ftsSql.includes('body_markdown') || !ftsSql.includes(WIKI_FTS_TOKENCHARS)) {
    db.exec('DROP TABLE IF EXISTS wiki_docs_fts');
    db.exec(`${WIKI_DOCS_FTS_SQL};`);
    rebuild = true;
    reasons.push('wiki_docs_fts_schema');
  }

  const trigramSql = sqliteTableSql(db, 'wiki_docs_trigram_fts');
  if (!trigramSql || !trigramSql.includes('tokenize = "trigram"')) {
    db.exec('DROP TABLE IF EXISTS wiki_docs_trigram_fts');
    db.exec(`${WIKI_DOCS_TRIGRAM_FTS_SQL};`);
    rebuild = true;
    reasons.push('wiki_docs_trigram_fts_schema');
  }

  const docCount = Number(db.prepare('SELECT COUNT(*) AS n FROM wiki_docs').get().n || 0);
  const ftsCount = ftsRowCount(db, 'wiki_docs_fts');
  const trigramCount = ftsRowCount(db, 'wiki_docs_trigram_fts');
  if (ftsCount !== docCount || trigramCount !== docCount) {
    rebuild = true;
    reasons.push('fts_row_count_mismatch');
  }
  if (!rebuild) return;
  if (options.deferRebuild === true && markSearchRebuildPending(options.filePath, reasons, {
    docCount,
    ftsCount,
    trigramCount
  })) {
    return;
  }
  rebuildSearchIndexes(db);
}

function ensureWikiDocColumn(db, columnName, definition) {
  ensureTableColumn(db, 'wiki_docs', columnName, definition);
}

function ensureTableColumn(db, tableName, columnName, definition) {
  const rows = db.prepare(`PRAGMA table_info(${tableName})`).all();
  if (rows.some((row) => row.name === columnName)) return;
  db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
}

function getDocByPath(db, docPath) {
  return db.prepare('SELECT * FROM wiki_docs WHERE path = ?').get(docPath);
}

function getDocById(db, id) {
  return db.prepare('SELECT * FROM wiki_docs WHERE id = ? OR path = ?').get(id, id);
}

function createFtsStatements(db) {
  return {
    deleteFts: db.prepare('DELETE FROM wiki_docs_fts WHERE doc_id = ?'),
    insertFts: db.prepare(
      'INSERT INTO wiki_docs_fts(doc_id, title, summary, body_text, body_markdown, tags_text) VALUES (?, ?, ?, ?, ?, ?)'
    ),
    deleteTrigramFts: db.prepare('DELETE FROM wiki_docs_trigram_fts WHERE doc_id = ?'),
    insertTrigramFts: db.prepare(
      'INSERT INTO wiki_docs_trigram_fts(doc_id, body_markdown) VALUES (?, ?)'
    )
  };
}

function insertFts(db, doc, statements: any = null) {
  const ftsStatements = statements || createFtsStatements(db);
  ftsStatements.deleteFts.run(doc.id);
  ftsStatements.insertFts.run(doc.id, doc.title, doc.summary, doc.body_text, doc.body_markdown, doc.tags_text);
  ftsStatements.deleteTrigramFts.run(doc.id);
  ftsStatements.insertTrigramFts.run(doc.id, doc.body_markdown);
}

function deleteFts(db, docId, statements: any = null) {
  const ftsStatements = statements || createFtsStatements(db);
  ftsStatements.deleteFts.run(docId);
  ftsStatements.deleteTrigramFts.run(docId);
}

function rebuildSearchIndexes(db, options: any = {}) {
  db.prepare('DELETE FROM wiki_docs_fts').run();
  db.prepare('DELETE FROM wiki_docs_trigram_fts').run();
  const batchSize = Math.max(1, Math.min(5000, Number(options.batchSize || FTS_REBUILD_BATCH_SIZE) || FTS_REBUILD_BATCH_SIZE));
  const totalDocs = Number(db.prepare('SELECT COUNT(*) AS n FROM wiki_docs').get().n || 0);
  const selectBatch = db.prepare(
    `SELECT *
     FROM wiki_docs
     WHERE doc_pk > @afterDocPk
     ORDER BY doc_pk ASC
     LIMIT @limit`
  );
  const ftsStatements = createFtsStatements(db);
  let afterDocPk = 0;
  let indexed = 0;
  let batchIndex = 0;
  appendEvent(db, 'fts_rebuild_start', '', 'Rebuilding wiki search indexes', { total_docs: totalDocs, batch_size: batchSize });
  while (true) {
    const docs = selectBatch.all({ afterDocPk, limit: batchSize });
    if (!docs.length) break;
    batchIndex += 1;
    for (const doc of docs) {
      insertFts(db, doc, ftsStatements);
      afterDocPk = Math.max(afterDocPk, Number(doc.doc_pk || 0));
      indexed += 1;
    }
    if (batchIndex === 1 || indexed >= totalDocs || batchIndex % 10 === 0) {
      appendEvent(db, 'fts_rebuild_progress', '', 'Rebuilding wiki search indexes', {
        indexed_docs: indexed,
        total_docs: totalDocs,
        batch: batchIndex
      });
    }
  }
  appendEvent(db, 'fts_rebuild_done', '', 'Rebuilt wiki search indexes', { indexed_docs: indexed, total_docs: totalDocs });
}

async function rebuildSearchIndexesIncremental(dataRoot, config: any = {}, options: any = {}) {
  const db = openWikiDb(dataRoot, config);
  db.prepare('DELETE FROM wiki_docs_fts').run();
  db.prepare('DELETE FROM wiki_docs_trigram_fts').run();
  const batchSize = Math.max(
    1,
    Math.min(1000, Number(options.batchSize || DEFERRED_FTS_REBUILD_BATCH_SIZE) || DEFERRED_FTS_REBUILD_BATCH_SIZE)
  );
  const yieldMs = Math.max(0, Math.min(1000, Number(options.yieldMs ?? 10) || 0));
  const totalDocs = Number(db.prepare('SELECT COUNT(*) AS n FROM wiki_docs').get().n || 0);
  const selectBatch = db.prepare(
    `SELECT *
     FROM wiki_docs
     WHERE doc_pk > @afterDocPk
     ORDER BY doc_pk ASC
     LIMIT @limit`
  );
  const ftsStatements = createFtsStatements(db);
  let afterDocPk = 0;
  let indexed = 0;
  let batchIndex = 0;
  appendEvent(db, 'fts_rebuild_deferred_start', '', 'Deferred wiki search index rebuild started', { total_docs: totalDocs, batch_size: batchSize });
  while (true) {
    const docs = selectBatch.all({ afterDocPk, limit: batchSize });
    if (!docs.length) break;
    batchIndex += 1;
    for (const doc of docs) {
      insertFts(db, doc, ftsStatements);
      afterDocPk = Math.max(afterDocPk, Number(doc.doc_pk || 0));
      indexed += 1;
    }
    if (batchIndex === 1 || indexed >= totalDocs || batchIndex % 10 === 0) {
      appendEvent(db, 'fts_rebuild_deferred_progress', '', 'Deferred wiki search index rebuild progress', {
        indexed_docs: indexed,
        total_docs: totalDocs,
        batch: batchIndex
      });
    }
    if (yieldMs > 0 && indexed < totalDocs) {
      await delay(yieldMs);
    }
  }
  appendEvent(db, 'fts_rebuild_deferred_done', '', 'Deferred wiki search index rebuild done', { indexed_docs: indexed, total_docs: totalDocs });
  return { ok: true, indexed, totalDocs };
}

async function runDeferredSearchRebuild(key, dataRoot, config: any = {}, options: any = {}) {
  const pending = pendingSearchRebuilds.get(key);
  if (!pending || pending.running) return { ok: false, reason: 'not_pending' };
  pending.running = true;
  pending.timer = null;
  pending.updatedAt = isoNow();
  pendingSearchRebuilds.set(key, pending);
  try {
    const out = await rebuildSearchIndexesIncremental(dataRoot, config, options);
    pendingSearchRebuilds.delete(key);
    return out;
  } catch (err) {
    pending.running = false;
    pending.lastError = err && err.message ? err.message : String(err || 'fts_rebuild_failed');
    pending.updatedAt = isoNow();
    pendingSearchRebuilds.set(key, pending);
    return { ok: false, error: pending.lastError };
  }
}

function scheduleDeferredSearchRebuild(dataRoot, config: any = {}, options: any = {}) {
  const key = searchRebuildKey(wikiDbPath(dataRoot, config));
  const pending = key ? pendingSearchRebuilds.get(key) : null;
  if (!pending) return { scheduled: false, pending: false };
  if (pending.running) return { scheduled: false, pending: true, running: true };
  if (pending.timer) return { scheduled: true, pending: true, running: false };
  const delayMs = Math.max(0, Math.min(60000, Number(options.delayMs ?? DEFERRED_FTS_REBUILD_DELAY_MS) || 0));
  pending.timer = setTimeout(() => {
    runDeferredSearchRebuild(key, dataRoot, config, {
      batchSize: options.batchSize || DEFERRED_FTS_REBUILD_BATCH_SIZE,
      yieldMs: options.yieldMs ?? 10
    }).catch(() => {});
  }, delayMs);
  if (typeof pending.timer.unref === 'function') pending.timer.unref();
  pending.updatedAt = isoNow();
  pendingSearchRebuilds.set(key, pending);
  return {
    scheduled: true,
    pending: true,
    running: false,
    reasons: Array.isArray(pending.reasons) ? pending.reasons : []
  };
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
  db.prepare(
    `INSERT INTO wiki_events(id, event_type, doc_id, message, meta_json, created_at)
     VALUES (@id, @event_type, @doc_id, @message, @meta_json, @created_at)`
  ).run(row);
  return row;
}

function queueVectorSync(db, docId, op) {
  const cleanDocId = String(docId || '').trim();
  if (!cleanDocId) return null;
  const cleanOp = op === 'delete' ? 'delete' : 'upsert';
  const now = isoNow();
  db.prepare(
    `INSERT INTO vector_sync_queue(id, doc_id, op, attempts, last_error, created_at, updated_at)
     VALUES (@id, @doc_id, @op, 0, '', @created_at, @updated_at)`
    + ` ON CONFLICT(doc_id) DO UPDATE SET
        op = CASE
          WHEN excluded.op = 'delete' THEN 'delete'
          WHEN vector_sync_queue.op = 'delete' THEN 'delete'
          ELSE 'upsert'
        END,
        attempts = 0,
        last_error = '',
        updated_at = excluded.updated_at`
  ).run({
    id: randomId('vsq'),
    doc_id: cleanDocId,
    op: cleanOp,
    created_at: now,
    updated_at: now
  });
  return cleanDocId;
}

function rebuildLinks(db, doc) {
  db.prepare('DELETE FROM wiki_links WHERE from_doc_id = ?').run(doc.id);
  const now = isoNow();
  const insert = db.prepare(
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
  db.prepare('DELETE FROM wiki_claims WHERE doc_id = ?').run(doc.id);
  db.prepare('DELETE FROM wiki_evidence WHERE doc_id = ?').run(doc.id);

  const claims = Array.isArray(claimsInput) ? claimsInput : extractClaims(doc.body_markdown);
  const evidence = Array.isArray(evidenceInput) ? evidenceInput : extractEvidence(doc.body_markdown);
  const now = isoNow();
  const insertClaim = db.prepare(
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

  const insertEvidence = db.prepare(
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
  const now = isoNow();
  const insert = db.prepare(
    `INSERT INTO wiki_assets(id, owner_doc_id, path, source_uri, mime_type, role, byte_size, content_hash, local_path, created_at, updated_at)
     VALUES (@id, @owner_doc_id, @path, @source_uri, @mime_type, @role, @byte_size, @content_hash, @local_path, @created_at, @updated_at)
     ON CONFLICT(path) DO UPDATE SET owner_doc_id = excluded.owner_doc_id, updated_at = excluded.updated_at`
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
  return ['sourcePath', 'source_path', 'rawPath', 'raw_path'].some((key) =>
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

function rebuildSourceLinks(db, doc, input: any = {}) {
  if (!doc || doc.layer !== 'wiki') return;
  const now = isoNow();
  const existing = db.prepare('SELECT * FROM wiki_source_links WHERE wiki_doc_id = ?').all(doc.id);
  const explicit = sourceLinkInput(input);
  const preserved = explicit || hasSourceLinkInput(input)
    ? []
    : existing.filter((row) => row.link_type === 'source');
  const evidenceLinks = db.prepare(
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
  for (const link of [...preserved, explicit, ...evidenceLinks].filter(Boolean)) {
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
  db.prepare('DELETE FROM wiki_source_links WHERE wiki_doc_id = ?').run(doc.id);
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

function insertDocRow(db, input, options: any = {}) {
  const doc = buildDocInput(input);
  const now = isoNow();
  const row = {
    ...doc,
    created_at: options.createdAt || now,
    updated_at: options.updatedAt || now
  };
  if (row.layer === 'wiki' && options.vectorSyncEnabled === false) {
    row.vector_status = 'skipped';
    row.vector_hash = '';
    row.vector_indexed_revision = 0;
  }
  db.prepare(
    `INSERT INTO wiki_docs(
      id, layer, type, path, category, sort_order, title, source_uri, mime_type, output_format, body_markdown, body_text, summary,
      tags_json, tags_text, status, immutable, content_hash, source_revision, vector_hash, vector_status,
      vector_updated_at, vector_indexed_revision, revision, created_at, updated_at
    ) VALUES (
      @id, @layer, @type, @path, @category, @sort_order, @title, @source_uri, @mime_type, @output_format, @body_markdown, @body_text, @summary,
      @tags_json, @tags_text, @status, @immutable, @content_hash, @source_revision, @vector_hash, @vector_status,
      @vector_updated_at, @vector_indexed_revision, @revision, @created_at, @updated_at
    )`
  ).run(row);
  insertFts(db, row, options.ftsStatements || null);
  rebuildLinks(db, row);
  rebuildClaimsAndEvidence(db, row, input.claims || input.wiki_claims, input.evidence || input.wiki_evidence);
  rebuildSourceLinks(db, row, input);
  upsertAssets(db, row);
  if (row.layer === 'wiki' && options.vectorSyncEnabled !== false) queueVectorSync(db, row.id, 'upsert');
  appendEvent(db, 'doc_create', row.id, `Created ${row.path}`, { path: row.path, type: row.type });
  return row;
}

function updateDocRow(db, idOrPath, patch, options: any = {}) {
  const existing = getDocById(db, idOrPath);
  if (!existing) throw new Error(`wiki_doc_not_found:${idOrPath}`);
  if (existing.layer === 'raw' && !options.allowRawUpdate) {
    throw new Error(`raw_source_immutable:${existing.path}`);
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
  const sourceUri = Object.prototype.hasOwnProperty.call(patch, 'source_uri')
    ? String(patch.source_uri || '')
    : Object.prototype.hasOwnProperty.call(patch, 'sourceUri')
      ? String(patch.sourceUri || '')
      : existing.source_uri;
  const now = isoNow();
  const nextRevision = Number(existing.revision || 1) + 1;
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
    content_hash: sha256(bodyMarkdown),
    revision: nextRevision,
    vector_status: existing.layer === 'wiki' && options.vectorSyncEnabled !== false ? 'pending' : 'skipped',
    vector_hash: '',
    vector_indexed_revision: 0,
    updated_at: now
  };
  db.prepare(
    `UPDATE wiki_docs SET
      type = @type, category = @category, sort_order = @sort_order,
      title = @title, source_uri = @source_uri,
      body_markdown = @body_markdown, body_text = @body_text, summary = @summary,
      tags_json = @tags_json, tags_text = @tags_text, status = @status, content_hash = @content_hash,
      revision = @revision, updated_at = @updated_at, vector_status = @vector_status,
      vector_hash = @vector_hash, vector_indexed_revision = @vector_indexed_revision
     WHERE id = @id`
  ).run(row);
  db.prepare(
    `INSERT INTO wiki_revisions(id, doc_id, revision, body_markdown, summary, change_summary, created_at)
     VALUES (@id, @doc_id, @revision, @body_markdown, @summary, @change_summary, @created_at)`
  ).run({
    id: randomId('rev'),
    doc_id: existing.id,
    revision: nextRevision,
    body_markdown: bodyMarkdown,
    summary,
    change_summary: String(options.changeSummary || patch.change_summary || 'update'),
    created_at: now
  });
  insertFts(db, row, options.ftsStatements || null);
  rebuildLinks(db, row);
  rebuildClaimsAndEvidence(db, row, patch.claims || patch.wiki_claims, patch.evidence || patch.wiki_evidence);
  rebuildSourceLinks(db, row, patch);
  upsertAssets(db, row);
  if (row.layer === 'wiki' && options.vectorSyncEnabled !== false) queueVectorSync(db, row.id, 'upsert');
  appendEvent(db, 'doc_update', row.id, `Updated ${row.path}`, { path: row.path, revision: nextRevision });
  return getDocById(db, row.id);
}

function createDocDeleteStatements(db) {
  return {
    ...createFtsStatements(db),
    deleteLinks: db.prepare('DELETE FROM wiki_links WHERE from_doc_id = ?'),
    deleteClaims: db.prepare('DELETE FROM wiki_claims WHERE doc_id = ?'),
    deleteEvidence: db.prepare('DELETE FROM wiki_evidence WHERE doc_id = ?'),
    deleteSourceLinks: db.prepare('DELETE FROM wiki_source_links WHERE wiki_doc_id = ? OR raw_path = ?'),
    deleteAssets: db.prepare('DELETE FROM wiki_assets WHERE owner_doc_id = ?'),
    deleteRevisions: db.prepare('DELETE FROM wiki_revisions WHERE doc_id = ?'),
    deleteVectorQueue: db.prepare('DELETE FROM vector_sync_queue WHERE doc_id = ?'),
    deleteDoc: db.prepare('DELETE FROM wiki_docs WHERE id = ?')
  };
}

function deleteDocRow(db, idOrPath, hardDelete = true, options: any = {}) {
  const existing = getDocById(db, idOrPath);
  if (!existing) throw new Error(`wiki_doc_not_found:${idOrPath}`);
  if (!hardDelete) {
    return updateDocRow(db, existing.id, { status: 'archived' }, {
      changeSummary: 'archive',
      vectorSyncEnabled: options.vectorSyncEnabled
    });
  }
  const deleteStatements = options.deleteStatements || createDocDeleteStatements(db);
  deleteStatements.deleteLinks.run(existing.id);
  deleteStatements.deleteClaims.run(existing.id);
  deleteStatements.deleteEvidence.run(existing.id);
  deleteStatements.deleteSourceLinks.run(existing.id, existing.path);
  deleteStatements.deleteAssets.run(existing.id);
  deleteStatements.deleteRevisions.run(existing.id);
  deleteStatements.deleteVectorQueue.run(existing.id);
  deleteStatements.deleteDoc.run(existing.id);
  deleteFts(db, existing.id, deleteStatements);
  if (existing.layer === 'wiki' && options.vectorSyncEnabled !== false) queueVectorSync(db, existing.id, 'delete');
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

function moveDocRow(db, idOrPath, input: any = {}, options: any = {}) {
  const existing = getDocById(db, idOrPath);
  if (!existing) throw new Error(`wiki_doc_not_found:${idOrPath}`);
  if (existing.layer === 'wiki' && ['schema.md', 'log.md'].includes(existing.path)) {
    throw new Error(`wiki_system_page_move_blocked:${existing.path}`);
  }
  const title = String(input.title || existing.title || '').trim() || existing.title;
  const type = String(input.type || existing.type || (existing.layer === 'raw' ? 'source' : 'concept')).trim() || (existing.layer === 'raw' ? 'source' : 'concept');
  const category = String(input.category || existing.category || '').trim();
  const sortOrderRaw = Number(input.sort_order ?? input.sortOrder ?? existing.sort_order ?? 0);
  const sortOrder = Number.isFinite(sortOrderRaw) ? Math.max(0, Math.floor(sortOrderRaw)) : 0;
  const nextPath = normalizePath(input.newPath || input.path || existing.path, title, existing.layer, type);
  const duplicate = getDocByPath(db, nextPath);
  if (duplicate && duplicate.id !== existing.id) throw new Error(`wiki_path_exists:${nextPath}`);

  const now = isoNow();
  const nextRevision = Number(existing.revision || 1) + 1;
  const row = {
    ...existing,
    path: nextPath,
    title,
    type,
    category,
    sort_order: sortOrder,
    revision: nextRevision,
    vector_status: existing.layer === 'wiki' && options.vectorSyncEnabled !== false ? 'pending' : 'skipped',
    vector_hash: '',
    vector_indexed_revision: 0,
    updated_at: now
  };
  db.prepare(
    `UPDATE wiki_docs SET
      path = @path, title = @title, type = @type, category = @category, sort_order = @sort_order,
      revision = @revision, updated_at = @updated_at, vector_status = @vector_status,
      vector_hash = @vector_hash, vector_indexed_revision = @vector_indexed_revision
     WHERE id = @id`
  ).run(row);
  insertFts(db, row);
  db.prepare(
    `INSERT INTO wiki_revisions(id, doc_id, revision, body_markdown, summary, change_summary, created_at)
     VALUES (@id, @doc_id, @revision, @body_markdown, @summary, @change_summary, @created_at)`
  ).run({
    id: randomId('rev'),
    doc_id: existing.id,
    revision: nextRevision,
    body_markdown: existing.body_markdown,
    summary: existing.summary,
    change_summary: `move ${existing.path} -> ${nextPath}`,
    created_at: now
  });

  if (nextPath !== existing.path) {
    db.prepare('UPDATE wiki_links SET target_path = ? WHERE target_path = ?').run(nextPath, existing.path);
    db.prepare('UPDATE wiki_evidence SET source_path = ? WHERE source_path = ?').run(nextPath, existing.path);
    db.prepare('UPDATE wiki_source_links SET raw_path = ? WHERE raw_path = ?').run(nextPath, existing.path);
    db.prepare('UPDATE wiki_source_links SET wiki_path = ? WHERE wiki_doc_id = ?').run(nextPath, existing.id);
    const referencing = db.prepare(
      'SELECT id, body_markdown FROM wiki_docs WHERE status = ? AND body_markdown LIKE ?'
    ).all('active', `%[[${existing.path}%`);
    for (const ref of referencing) {
      const rewritten = rewriteWikiLinkTarget(ref.body_markdown, existing.path, nextPath);
      if (rewritten !== ref.body_markdown) {
        updateDocRow(db, ref.id, { body_markdown: rewritten }, {
          changeSummary: `rewrite link ${existing.path} -> ${nextPath}`,
          vectorSyncEnabled: options.vectorSyncEnabled
        });
      }
    }
  }

  const moved = getDocById(db, existing.id);
  rebuildLinks(db, moved);
  if (moved.layer === 'wiki' && options.vectorSyncEnabled !== false) queueVectorSync(db, existing.id, 'upsert');
  appendEvent(db, 'doc_move', existing.id, `Moved ${existing.path} to ${nextPath}`, {
    old_path: existing.path,
    path: nextPath,
    category,
    sort_order: sortOrder
  });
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

function renameWikiFolder(dataRoot, input: any = {}, config = {}) {
  const cfg = normalizeConfig(config);
  const vectorSyncEnabled = shouldQueueVectorSyncForConfig(cfg);
  const out = withDb(dataRoot, cfg, (db) => {
    const tx = db.transaction(() => {
      const oldPath = normalizeFolderPath(input.path || input.oldPath, input.layer || 'wiki');
      const newPath = normalizeFolderPath(input.newPath || input.path, folderLayerFromPath(oldPath));
      if (folderLayerFromPath(oldPath) !== folderLayerFromPath(newPath)) throw new Error('wiki_folder_layer_change_blocked');
      if (newPath.startsWith(`${oldPath}/`)) throw new Error(`wiki_folder_move_into_self_blocked:${oldPath}:${newPath}`);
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
      const childFolders = db.prepare('SELECT * FROM wiki_folders WHERE path LIKE ?').all(`${oldPath}/%`);
      for (const folder of childFolders) {
        const nextChildPath = rewritePathPrefix(folder.path, oldPath, newPath);
        db.prepare('UPDATE wiki_folders SET path = ?, name = ?, updated_at = ? WHERE id = ?')
          .run(nextChildPath, folderNameFromPath(nextChildPath), now, folder.id);
      }
      const docs = db.prepare('SELECT id, path FROM wiki_docs WHERE path LIKE ?').all(`${oldPath}/%`);
      for (const doc of docs) {
        moveDocRow(db, doc.id, { newPath: rewritePathPrefix(doc.path, oldPath, newPath) }, { vectorSyncEnabled });
      }
      appendEvent(db, 'folder_rename', existing?.id || '', `Renamed folder ${oldPath} to ${newPath}`, { old_path: oldPath, path: newPath });
      return db.prepare('SELECT * FROM wiki_folders WHERE path = ?').get(newPath);
    });
    return tx();
  });
  scheduleVectorSyncDrain(dataRoot, { limit: 100 }, cfg);
  return out;
}

function moveWikiFolder(dataRoot, input: any = {}, config = {}) {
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
  }, config);
}

function deleteWikiFolder(dataRoot, input: any = {}, config = {}) {
  const cfg = normalizeConfig(config);
  const vectorSyncEnabled = shouldQueueVectorSyncForConfig(cfg);
  const out = withDb(dataRoot, cfg, (db) => {
    const tx = db.transaction(() => {
      const folderPath = normalizeFolderPath(input.path, input.layer || 'wiki');
      if (folderPath === 'wiki' || folderPath === 'raw') throw new Error(`wiki_folder_root_delete_blocked:${folderPath}`);
      const childDocs = db.prepare(
        'SELECT id, path, layer, status FROM wiki_docs WHERE path LIKE ? ORDER BY length(path) DESC, path DESC'
      ).all(`${folderPath}/%`);
      const deleteStatements = createDocDeleteStatements(db);
      for (const doc of childDocs) {
        deleteDocRow(db, doc.id, true, { vectorSyncEnabled, deleteStatements });
      }
      const folderDelete = db.prepare('DELETE FROM wiki_folders WHERE path = ? OR path LIKE ?').run(folderPath, `${folderPath}/%`);
      appendEvent(db, 'folder_delete', '', `Deleted folder ${folderPath}`, {
        path: folderPath,
        deleted_docs: childDocs.length,
        deleted_folders: Number(folderDelete.changes || 0)
      });
      return {
        ok: true,
        path: folderPath,
        deletedDocs: childDocs.length,
        deletedFolders: Number(folderDelete.changes || 0)
      };
    });
    return tx();
  });
  if (vectorSyncEnabled && Number(out?.deletedDocs || 0) > 0) {
    scheduleVectorSyncDrain(dataRoot, { limit: Math.max(100, Number(out.deletedDocs || 0) + 1), delayMs: 25 }, cfg);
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
  const cleanRelative = String(relativePath || '').replaceAll('\\', '/').replace(/^\/+/, '');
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
  const vectorSyncEnabled = shouldQueueVectorSyncForConfig(cfg);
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
      const ftsStatements = createFtsStatements(db);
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
            vectorSyncEnabled,
            ftsStatements
          });
          stats.updated += 1;
        } else {
          row = insertDocRow(db, docInput, { vectorSyncEnabled, ftsStatements });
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
  scheduleVectorSyncDrain(dataRoot, { limit: Math.max(100, stats.imported + 1), delayMs: 25 }, cfg);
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

- Human curates raw sources, asks questions, and saves reviewed wiki pages.
- LLM maintains source-based wiki pages, links, summaries, claims, evidence, and log.
- LLM never rewrites immutable raw sources.

## Page conventions

- Raw source path: raw/<slug>.md
- Source summary path: wiki/sources/<slug>.md
- Concept path: wiki/concepts/<slug>.md
- Entity path: wiki/entities/<slug>.md
- Query page path: wiki/queries/<slug>.md
- Internal links use [[path]] or [[path|label]].

## Ingest workflow

1. Read one saved raw source unless batch mode is explicitly requested.
2. Discuss or record key takeaways.
3. Generate one editable wiki document for the source.
4. Let the user review and edit the generated document before saving.
5. Add claim IDs and evidence IDs through Key Claims and Evidence sections.
6. Append log.md when the user saves.

## Query workflow

1. Search wiki pages before raw sources.
2. Cite wiki pages and raw sources.
3. Offer to save valuable answers as wiki/queries/<slug>.md.

`;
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
  }, { changeSummary: `append log ${eventType}` });
}

function vectorDrainKey(dataRoot, config: any = {}) {
  return wikiDbPath(dataRoot, config);
}

function clampVectorSyncLimit(value, fallback = 100, maxValue = Number.MAX_SAFE_INTEGER) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(1, Math.min(maxValue, Math.floor(n)));
}

function vectorSyncEmbeddingProvider(cfg: any = {}) {
  return String(cfg.embeddingProvider || '').trim().toLowerCase().replace(/-/g, '_');
}

function vectorSyncBatchMaxFor(cfg: any = {}): number {
  if (vectorSyncEmbeddingProvider(cfg) !== 'local_transformers') return 256;
  const device = String(cfg.embeddingDevice || '').trim().toLowerCase();
  return device === 'webgpu' || device === 'auto'
    ? LOCAL_TRANSFORMERS_WEBGPU_VECTOR_SYNC_BATCH_MAX
    : LOCAL_TRANSFORMERS_VECTOR_SYNC_BATCH_MAX;
}

function clampVectorSyncBatchSize(value, fallback: number = Number(DEFAULT_WIKI_CONFIG.vectorSyncBatchSize), maxValue: number = 256) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(1, Math.min(maxValue, Math.floor(n)));
}

function vectorSyncBatchSizeFor(input: any = {}, cfg: any = {}) {
  const maxBatchSize = vectorSyncBatchMaxFor(cfg);
  const fallback = Math.min(DEFAULT_WIKI_CONFIG.vectorSyncBatchSize, maxBatchSize);
  return clampVectorSyncBatchSize(input.batchSize ?? input.batch_size ?? cfg.vectorSyncBatchSize, fallback, maxBatchSize);
}

function emitVectorSyncProgress(input: any = {}, progress: any = {}) {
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
      ...progress
    });
  } catch {
    // Progress reporting is observational and must not fail vector indexing.
  }
}

function throwIfVectorSyncCanceled(input: any = {}) {
  if (typeof input.shouldCancel === 'function' && input.shouldCancel()) {
    throw new Error('job_canceled');
  }
}

function pendingVectorSyncCount(db) {
  try {
    return Number(db.prepare('SELECT COUNT(*) AS n FROM vector_sync_queue').get().n || 0);
  } catch {
    return 0;
  }
}

function pushReason(map, reason, count = 1) {
  const key = String(reason || '').trim();
  if (!key || count <= 0) return;
  map.set(key, Number(map.get(key) || 0) + count);
}

function vectorQueueSummary(db, config: any = {}) {
  const support = getWikiVectorSupportStatus(config);
  const rows = db.prepare(
    `SELECT q.op, q.attempts, q.last_error,
            d.id AS wiki_doc_id, d.layer, d.status, d.vector_status
     FROM vector_sync_queue q
     LEFT JOIN wiki_docs d ON d.id = q.doc_id
     ORDER BY q.created_at ASC`
  ).all();
  const byOp: any = {};
  const byStatus: any = {};
  const reasonCounts = new Map();
  for (const row of rows) {
    const op = String(row.op || 'unknown');
    const vectorStatus = row.wiki_doc_id ? String(row.vector_status || 'unknown') : 'missing';
    byOp[op] = Number(byOp[op] || 0) + 1;
    byStatus[vectorStatus] = Number(byStatus[vectorStatus] || 0) + 1;
    if (op === 'delete') {
      pushReason(reasonCounts, 'delete_cleanup');
    } else if (!row.wiki_doc_id) {
      pushReason(reasonCounts, 'doc_missing_cleanup');
    } else if (String(row.layer || '') !== 'wiki' || String(row.status || '') !== 'active') {
      pushReason(reasonCounts, 'non_wiki_cleanup');
    } else if (Number(row.attempts || 0) > 0 || String(row.last_error || '').trim() || String(row.vector_status || '') === 'failed') {
      pushReason(reasonCounts, 'retry_after_failure');
    } else {
      pushReason(reasonCounts, 'pending_write');
    }
  }
  if (rows.length > 0 && !support.ok && support.reason !== 'embedding_disabled') {
    pushReason(reasonCounts, 'support_unavailable', rows.length);
  }
  return {
    total: rows.length,
    byOp,
    byStatus,
    reasons: [...reasonCounts.entries()]
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => Number(b.count || 0) - Number(a.count || 0) || String(a.reason).localeCompare(String(b.reason))),
    support
  };
}

function sampledVectorRevisionMismatchCount(db, _config: any = {}, limit = 200) {
  const rows = db.prepare(
    `SELECT *
     FROM wiki_docs
     WHERE status = 'active' AND layer = 'wiki' AND vector_status = 'synced'
     ORDER BY vector_updated_at DESC
     LIMIT ?`
  ).all(Math.max(1, Math.min(1000, Number(limit || 200))));
  let mismatches = 0;
  for (const row of rows) {
    if (Number(row.vector_indexed_revision || 0) !== Number(row.revision || 0)) mismatches += 1;
  }
  return { sampled: rows.length, mismatches };
}

function vectorReindexStatus(db, dataRoot, config: any = {}, queue: any = null) {
  const support = getWikiVectorSupportStatus(config);
  const queueSummary = queue || vectorQueueSummary(db, config);
  const activeWiki = Number(db.prepare("SELECT COUNT(*) AS n FROM wiki_docs WHERE status = 'active' AND layer = 'wiki'").get().n || 0);
  const syncedWiki = Number(
    db.prepare("SELECT COUNT(*) AS n FROM wiki_docs WHERE status = 'active' AND layer = 'wiki' AND vector_status = 'synced' AND vector_indexed_revision = revision").get().n || 0
  );
  const failedWiki = Number(db.prepare("SELECT COUNT(*) AS n FROM wiki_docs WHERE vector_status = 'failed'").get().n || 0);
  const reasons = [];
  if (Number(queueSummary.total || 0) > 0) reasons.push('queue_pending');
  if (failedWiki > 0) reasons.push('failed_rows');
  if (!support.ok && support.reason !== 'embedding_disabled' && (activeWiki > 0 || Number(queueSummary.total || 0) > 0)) {
    reasons.push('support_unavailable');
  }
  if (support.ok && activeWiki > 0 && syncedWiki === 0 && Number(queueSummary.total || 0) === 0) {
    reasons.push('config_changed_or_unknown');
  }
  const mismatchSample = support.ok && syncedWiki > 0 ? sampledVectorRevisionMismatchCount(db, config) : { sampled: 0, mismatches: 0 };
  if (mismatchSample.mismatches > 0) reasons.push('vector_revision_mismatch');
  return {
    needed: reasons.length > 0,
    reasons,
    currentTable: String(support.tableName || ''),
    supportReason: String(support.reason || ''),
    activeWiki,
    syncedWiki,
    failedWiki,
    mismatchSample,
    dataRoot: String(dataRoot || '')
  };
}

function scheduleVectorSyncDrain(dataRoot, input: any = {}, config = {}) {
  return {
    scheduled: false,
    running: false,
    reason: 'manual_vector_sync',
    mode: String(normalizeConfig(config).vectorSyncMode || 'manual'),
    requested: {
      limit: clampVectorSyncLimit(input?.limit, 100),
      batchSize: Number(input?.batchSize ?? input?.batch_size ?? 0) || 0,
      preferDocId: String(input?.preferDocId || input?.docId || '').trim()
    }
  };
}

function scheduleVectorSyncAfterWrite(dataRoot, config: any = {}, rowOrResult: any = {}) {
  const docId = String(rowOrResult?.id || rowOrResult?.doc_id || '').trim();
  return scheduleVectorSyncDrain(dataRoot, { limit: 100, preferDocId: docId }, config);
}

const vectorRetryLocks = new Map();

function withVectorRetryLock(dataRoot, config, fn) {
  const key = vectorDrainKey(dataRoot, config);
  const previous = vectorRetryLocks.get(key) || Promise.resolve();
  const next = previous.catch(() => {}).then(fn);
  const stored = next.finally(() => {
    if (vectorRetryLocks.get(key) === stored) vectorRetryLocks.delete(key);
  });
  vectorRetryLocks.set(key, stored);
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
  const out = {
    ok: true,
    databaseFile: wikiDbPath(dataRoot, config),
    docs: db.prepare('SELECT COUNT(*) AS n FROM wiki_docs').get().n,
    vectorPending: pendingVectorSyncCount(db),
    searchIndexRebuild: scheduleDeferredSearchRebuild(dataRoot, config, {
      delayMs: DEFERRED_FTS_REBUILD_DELAY_MS,
      batchSize: DEFERRED_FTS_REBUILD_BATCH_SIZE,
      yieldMs: 10
    })
  };
  wikiInitResults.set(key, out);
  return out;
}

function withDb(dataRoot, config, fn) {
  const db = openWikiDb(dataRoot, config);
  return fn(db);
}

function createWikiDoc(dataRoot, input, config: any = {}) {
  const cfg = normalizeConfig(config);
  const vectorSyncEnabled = shouldQueueVectorSyncForConfig(cfg);
  const body = String(input?.body_markdown || input?.bodyMarkdown || '');
  const layer = String(input?.layer || 'wiki');
  if (layer !== 'raw' && body.length > maxWikiPageChars(cfg)) {
    return { status: 'split_required', candidates: suggestSplit({ bodyMarkdown: body }) };
  }
  const out = withDb(dataRoot, config, (db) => {
    const tx = db.transaction(() => {
      const row = insertDocRow(db, input, { vectorSyncEnabled });
      return row;
    });
    return tx();
  });
  scheduleVectorSyncAfterWrite(dataRoot, cfg, out);
  return out;
}

function updateWikiDoc(dataRoot, id, patch, config: any = {}) {
  const cfg = normalizeConfig(config);
  const vectorSyncEnabled = shouldQueueVectorSyncForConfig(cfg);
  const out = withDb(dataRoot, config, (db) => {
    const existing = getDocById(db, id);
    if (!existing) throw new Error(`wiki_doc_not_found:${id}`);
    if (existing.layer === 'raw') throw new Error(`raw_source_immutable:${existing.path}`);
    const body = Object.prototype.hasOwnProperty.call(patch || {}, 'body_markdown')
      ? String(patch.body_markdown || '')
      : Object.prototype.hasOwnProperty.call(patch || {}, 'bodyMarkdown')
        ? String(patch.bodyMarkdown || '')
        : null;
    if (body != null && body.length > maxWikiPageChars(cfg)) {
      return { status: 'split_required', candidates: suggestSplit({ bodyMarkdown: body }) };
    }
    const tx = db.transaction(() => {
      const row = updateDocRow(db, id, patch, { vectorSyncEnabled });
      return row;
    });
    return tx();
  });
  scheduleVectorSyncAfterWrite(dataRoot, cfg, out);
  return out;
}

function moveWikiDoc(dataRoot, id, input: any = {}, config = {}) {
  const cfg = normalizeConfig(config);
  const vectorSyncEnabled = shouldQueueVectorSyncForConfig(cfg);
  const out = withDb(dataRoot, cfg, (db) => {
    const tx = db.transaction(() => {
      const row = moveDocRow(db, id, input, { vectorSyncEnabled });
      return row;
    });
    return tx();
  });
  scheduleVectorSyncAfterWrite(dataRoot, cfg, out);
  return out;
}

function moveWikiDocs(dataRoot, input: any = {}, config = {}) {
  const cfg = normalizeConfig(config);
  const vectorSyncEnabled = shouldQueueVectorSyncForConfig(cfg);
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
  const targetLayer = folderLayerFromPath(targetFolder);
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
        const nextPath = `${targetFolder.replace(/\/+$/g, '')}/${fileNameFromWikiPath(existing.path, existing.title)}`;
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
        }, { vectorSyncEnabled }));
      }
      appendEvent(db, 'doc_bulk_move', '', `Bulk moved ${moved.length} docs to ${targetFolder}`, {
        path: targetFolder,
        target_folder: targetFolder,
        moved_docs: moved.length,
        skipped_docs: skipped.length
      });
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
  if (vectorSyncEnabled && Number(out?.movedCount || 0) > 0 && targetLayer === 'wiki') {
    scheduleVectorSyncDrain(dataRoot, { limit: Math.max(100, Number(out.movedCount || 0) + 1), delayMs: 25 }, cfg);
  }
  return out;
}

function reorderWikiDocs(dataRoot, input: any = {}, config = {}) {
  const items = Array.isArray(input.items) ? input.items : [];
  return withDb(dataRoot, config, (db) => {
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
          updated_at: isoNow()
        };
        db.prepare(
          'UPDATE wiki_docs SET category = @category, sort_order = @sort_order, updated_at = @updated_at WHERE id = @id'
        ).run(row);
        appendEvent(db, 'doc_reorder', existing.id, `Reordered ${existing.path}`, {
          path: existing.path,
          category: row.category,
          sort_order: row.sort_order
        });
        updated.push(getDocById(db, existing.id));
      }
      return updated;
    });
    return tx();
  });
}

function deleteWikiDoc(dataRoot, id, config: any = {}) {
  const cfg = normalizeConfig(config);
  const vectorSyncEnabled = shouldQueueVectorSyncForConfig(cfg);
  const out = withDb(dataRoot, cfg, (db) => {
    const tx = db.transaction(() => {
      const out = deleteDocRow(db, id, true, { vectorSyncEnabled });
      return out;
    });
    return tx();
  });
  scheduleVectorSyncDrain(dataRoot, { limit: 100, preferDocId: out?.id }, cfg);
  return out;
}

function deleteWikiDocs(dataRoot, input: any = {}, config: any = {}) {
  const cfg = normalizeConfig(config);
  const vectorSyncEnabled = shouldQueueVectorSyncForConfig(cfg);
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
        if (existing.path === 'schema.md' || existing.path === 'log.md') {
          throw new Error(`wiki_system_page_delete_blocked:${existing.path}`);
        }
        deleted.push(deleteDocRow(db, existing.id, true, { vectorSyncEnabled, deleteStatements }));
      }
      appendEvent(db, 'doc_bulk_delete', '', `Bulk deleted ${deleted.length} docs`, {
        deleted_docs: deleted.length,
        skipped_docs: skipped.length
      });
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
  if (vectorSyncEnabled && Number(out?.deletedCount || 0) > 0) {
    scheduleVectorSyncDrain(dataRoot, { limit: Math.max(100, Number(out.deletedCount || 0) + 1), delayMs: 25 }, cfg);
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

function attachSourceLinkSummary(db, doc) {
  if (!doc) return doc;
  if (doc.layer === 'raw') {
    return { ...doc, ...sourceLinkSummaryForRaw(db, doc.path) };
  }
  const rows = db.prepare(
    `SELECT raw_path, raw_revision, raw_hash, link_type, updated_at
     FROM wiki_source_links
     WHERE wiki_doc_id = ?
     ORDER BY updated_at DESC, raw_path ASC`
  ).all(doc.id);
  return {
    ...doc,
    source_link_count: rows.length,
    linked_raw_paths: rows.map((row) => row.raw_path).filter(Boolean),
    source_links: rows
  };
}

function shouldQueueVectorSyncForConfig(cfg: any = {}) {
  return cfg.semanticSearchEnabled !== false && vectorSyncEmbeddingProvider(cfg) !== 'disabled';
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
      `SELECT wiki_doc_id, wiki_path, raw_path, raw_revision, raw_hash, link_type, updated_at
       FROM wiki_source_links
       WHERE ${columnName} IN (${marks})`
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
      updated_at: link.updated_at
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
    const orderSql = sort === 'title'
      ? 'title ASC, path ASC'
      : sort === 'sidebar'
        ? "(CASE WHEN category != '' THEN category WHEN type != '' THEN type ELSE 'uncategorized' END) ASC, sort_order ASC, (length(path) - length(replace(path, '/', ''))) ASC, path ASC"
        : sort === 'source'
          ? '(SELECT COUNT(*) FROM wiki_source_links sl WHERE sl.wiki_doc_id = wiki_docs.id) DESC, updated_at DESC, path ASC'
          : 'updated_at DESC, path ASC';
    const sql = `SELECT ${columns} FROM wiki_docs ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY ${orderSql} LIMIT @limit OFFSET @offset`;
    params.limit = Math.max(1, Math.min(WIKI_LIST_DOCS_LIMIT_MAX, Number(filter.limit || WIKI_LIST_DOCS_DEFAULT_LIMIT)));
    params.offset = Math.max(0, Math.min(WIKI_LIST_DOCS_LIMIT_MAX, Number(filter.offset ?? filter.pageOffset ?? filter.page_offset ?? 0) || 0));
    return attachSourceLinkSummaries(db, db.prepare(sql).all(params).map((row) => rowToDoc(row)));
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
    return { ...doc, links, backlinks, claims, evidence, sourceEvidence };
  });
}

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
    source_revision: 1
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
      const nextRevision = Number(existing.source_revision || 1) + 1;
      deleteDocRow(db, existing.id, true);
      const row = insertDocRow(db, {
        layer: 'raw',
        type: 'source',
        title: String(input.title || existing.title || titleFromMarkdown(input.bodyMarkdown || input.body_markdown, 'Raw Source')),
        path: existing.path,
        source_uri: String(input.sourceUri || input.source_uri || existing.source_uri || ''),
        body_markdown: nextBody,
        summary: String(input.summary || existing.summary || ''),
        tags: Array.isArray(input.tags)
          ? input.tags
          : (() => {
              try { return JSON.parse(existing.tags_json || '[]'); } catch { return []; }
            })(),
        immutable: 1,
        source_revision: nextRevision
      });
      const staleEvidence = db.prepare(
        `SELECT DISTINCT doc_id FROM wiki_evidence
         WHERE source_path = ? AND (source_revision != ? OR source_hash != ?)`
      ).all(sourcePath, row.source_revision, row.content_hash);
      const markStale = db.prepare("UPDATE wiki_docs SET status = 'stale', updated_at = ? WHERE id = ?");
      for (const item of staleEvidence) markStale.run(isoNow(), item.doc_id);
      appendEvent(db, 'source_replace', row.id, `Replaced ${sourcePath}`, {
        path: sourcePath,
        source_revision: nextRevision,
        stale_docs: staleEvidence.length
      });
      return { ...row, stale_docs: staleEvidence.length };
    });
    return tx();
  });
  scheduleVectorSyncAfterWrite(dataRoot, cfg, out);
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
  return {
    trace: ['raw'],
    raw: contextDoc(raw, Number(cfg.maxRawSourceChars || DEFAULT_WIKI_CONFIG.maxRawSourceChars)),
    related: [],
    relatedPaths: []
  };
}

function contextMeta(context) {
  return {
    trace: Array.isArray(context?.trace) ? context.trace : [],
    relatedPaths: Array.isArray(context?.relatedPaths) ? context.relatedPaths : []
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
      status: String(row.status || 'active')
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

function selectSingleMaterializeChange(rawChanges) {
  const changes = Array.isArray(rawChanges) ? rawChanges.filter(Boolean) : [];
  if (changes.length <= 1) return changes;
  const scored = changes.map((change, index) => {
    const obj = asObject(change);
    const targetPath = String(valueByAliases(obj, ['path', 'targetPath', 'target_path']) || '').trim();
    let score = 0;
    if (targetPath.startsWith('wiki/sources/')) score += 100;
    if (targetPath.startsWith('wiki/concepts/')) score += 20;
    if (String(valueByAliases(obj, ['bodyMarkdown', 'body_markdown', 'markdown']) || '').trim()) score += 10;
    if (String(valueByAliases(obj, ['title']) || '').trim()) score += 5;
    return { change, index, score };
  });
  scored.sort((a, b) => (b.score - a.score) || (a.index - b.index));
  return [scored[0].change];
}

function defaultRawEvidence(raw, claimId) {
  const quote = String(raw?.body_text || raw?.body_markdown || '').slice(0, 240);
  return {
    claimId,
    evidenceId: `ev-${claimId}`,
    sourcePath: String(raw?.path || ''),
    sourceRevision: Number(raw?.source_revision || raw?.sourceRevision || 1),
    sourceHash: String(raw?.content_hash || raw?.contentHash || ''),
    usageType: 'evidence',
    citationLabel: String(raw?.title || raw?.path || ''),
    locator: 'body',
    quoteOffset: 0,
    quoteLength: quote.length,
    quote,
    confidence: 0.7
  };
}

function ensureSingleMaterializeEvidence(change, raw) {
  if (!raw?.path || change.claims.length || change.evidence.length) return change;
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
      status: 'active'
    }],
    evidence: [defaultRawEvidence(raw, claimId)]
  };
}

function normalizeMaterializeResponse(responseValue, raw, context, cfg) {
  const response = asObject(responseValue);
  const rawChanges = selectSingleMaterializeChange(materializeResponseChanges(responseValue));
  if (!rawChanges.length) throw new Error('invalid_materialize_response:document_required');
  const responseTags = uniqueTags(response.tags || response.tagList || response.tag_list || response.tags_text || response.tagsText);
  const changes = rawChanges.map((rawChange) => {
    const change = asObject(rawChange);
    const targetPath = materializeTargetPath(raw, change);
    if (!targetPath.startsWith('wiki/')) throw new Error(`invalid_materialize_response:target_must_be_wiki:${targetPath}`);
    const changeTypeValue = valueByAliases(change, ['changeType', 'change_type']);
    const changeType = String(changeTypeValue || '').trim();
    if (changeType && !new Set(['create', 'update', 'delete']).has(changeType)) {
      throw new Error(`invalid_materialize_response:change_type:${targetPath}`);
    }
    const bodyMarkdown = String(valueByAliases(change, ['bodyMarkdown', 'body_markdown', 'markdown']) || '').trim();
    if (changeType !== 'delete' && !bodyMarkdown) throw new Error(`invalid_materialize_response:body_required:${targetPath}`);
    if (bodyMarkdown.length > maxWikiPageChars(cfg, { materialize: true })) {
      throw new Error(`wiki_page_too_large:${targetPath}`);
    }
    const claims = normalizeWikiClaims(valueByAliases(change, ['claims', 'wikiClaims', 'wiki_claims']), bodyMarkdown);
    const evidence = normalizeWikiEvidence(valueByAliases(change, ['evidence', 'wikiEvidence', 'wiki_evidence']), raw, bodyMarkdown);
    const type = String(valueByAliases(change, ['type', 'docType', 'doc_type']) || '').trim();
    const category = String(valueByAliases(change, ['category']) || '').trim();
    let normalized = {
      path: targetPath,
      changeType: changeType || undefined,
      type: type || (targetPath.startsWith('wiki/sources/') ? 'source_summary' : ''),
      category: category || type || (targetPath.startsWith('wiki/sources/') ? 'source_summary' : ''),
      title: String(valueByAliases(change, ['title']) || titleFromMarkdown(bodyMarkdown, targetPath)),
      summary: String(valueByAliases(change, ['summary']) || firstSentences(bodyMarkdown, 1)),
      bodyMarkdown,
      claims,
      evidence,
      tags: uniqueTags(valueByAliases(change, ['tags', 'tagList', 'tag_list', 'tags_text', 'tagsText']))
    };
    if (!normalized.tags.length) {
      normalized.tags = uniqueTags([...responseTags, ...inferMaterializeTags(raw, normalized)], 8);
    }
    normalized = ensureSingleMaterializeEvidence(normalized, raw);
    assertSupportedMaterializeClaims(normalized);
    return normalized;
  });
  return {
    summary: String(response.summary || changes[0]?.summary || `Materialize ${raw.title}`).trim(),
    changes,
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
  const body: any = {
    metadata: {
      source: 'wiki_materialize',
      rag: {
        enabled: false
      }
    }
  };
  return body;
}

async function requestMaterializeCompletion(runtime, messages, timeoutCode = 'materialize_llm_timeout') {
  try {
    return await runPagedText({
      runtime,
      messages,
      timeoutCode,
      temperature: 0.2,
      maxContinuations: 3,
      unavailableCode: 'materialize_llm_model_unavailable',
      fetchImpl: runtime.fetchImpl,
      stream: true,
      onDelta: runtime.onDelta,
      reasoningAsContent: false,
      extraBody: materializeCompletionExtraBody(runtime)
    });
  } catch (err) {
    const message = String(err?.message || err || '');
    if (message.includes('model_unavailable')) throw new Error('materialize_llm_model_required');
    if (message.startsWith('llm_text_request_failed:')) {
      const parts = message.split(':');
      const status = err?.status || parts[1] || '';
      const detail = err?.detail || parts.slice(2).join(':');
      throw materializeLlmRequestError(status, detail, runtime, err?.url || '');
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
    onDelta: typeof upstreamConfig.onDelta === 'function' ? upstreamConfig.onDelta : undefined,
    modelMeta: upstreamConfig.modelMeta || upstream.modelMeta || {},
    modelOverrides: upstreamConfig.modelOverrides || upstream.modelOverrides || {},
    upstreamMaxBytes,
    maxBodyBytes: upstreamMaxBytes
  };
}

function buildMaterializeMessages(context) {
  const payload = {
    task: 'refine_raw_source_into_single_wiki_markdown',
    raw: context.raw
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

async function callMaterializeLlm(context, config: any = {}, upstreamConfig = {}) {
  const runtime = resolveMaterializeRuntime(config, upstreamConfig);
  if (!runtime.baseUrl) throw new Error('materialize_llm_base_url_required');
  if (!runtime.model) throw new Error('materialize_llm_model_required');

  const out = await requestMaterializeCompletion(runtime, buildMaterializeMessages(context), 'materialize_llm_timeout');
  const markdown = String(out?.text || '').trim();
  if (!markdown) {
    const preview = materializeLlmErrorPreview(out);
    throw new Error(`invalid_materialize_llm_json${preview ? `:${preview}` : ''}`);
  }
  const parsed = parseMaterializeJsonValue(markdown);
  if (parsed && typeof parsed === 'object' && materializeResponseChanges(parsed).length) {
    return { response: parsed, model: runtime.model, contentMode: 'json-text', chunkCount: 0 };
  }
  return {
    response: materializeResponseFromMarkdown(markdown, context),
    model: runtime.model,
    contentMode: out?.continuationCount ? 'markdown-continuation' : 'markdown',
    chunkCount: 0
  };
}

function materializedDocumentPayload(db, raw, materialized, provider, meta: any = {}) {
  const change = Array.isArray(materialized?.changes) ? materialized.changes[0] : null;
  if (!change) throw new Error('invalid_materialize_response:document_required');
  const existing = getDocByPath(db, change.path);
  return {
    provider,
    model: String(meta.model || ''),
    contentMode: String(meta.contentMode || 'json'),
    chunkCount: Number(meta.chunkCount || 0),
    context: contextMeta(materialized.context),
    document: {
      targetPath: change.path,
      changeType: existing ? 'update' : 'create',
      title: change.title,
      type: change.type || '',
      category: change.category || change.type || '',
      summary: change.summary,
      tags: uniqueTags(change.tags || []),
      bodyMarkdown: change.bodyMarkdown,
      claims: Array.isArray(change.claims) ? change.claims : [],
      evidence: Array.isArray(change.evidence) ? change.evidence : [],
      sourcePath: raw.path,
      sourceRevision: Number(raw.source_revision || 1),
      sourceHash: raw.content_hash,
      targetDocId: existing?.id || '',
      baseContentHash: existing?.content_hash || ''
    }
  };
}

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

  return withDb(dataRoot, cfg, (db) => {
    const raw = getDocById(db, input.rawDocId || input.raw_doc_id || input.id || input.path);
    if (!raw || raw.layer !== 'raw') throw new Error('raw_source_required');
    const materialized = normalizeMaterializeResponse(llm.response, raw, context, cfg);
    return materializedDocumentPayload(db, raw, materialized, provider, {
      model: llm.model,
      contentMode: llm.contentMode || (picked.response ? 'structured' : 'json'),
      chunkCount: llm.chunkCount
    });
  });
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

function buildWikiFtsSearch(query, options: any = {}) {
  const terms = extractWikiSearchKeywords(query, options.maxTerms || 16);
  const bm25Query = terms.map(ftsPhrase).join(' OR ');
  const trigramTerms = terms
    .filter((term) => term.length >= 3 && /[^A-Za-z0-9가-힣\s]/.test(term))
    .slice(0, 8);
  const trigramQuery = trigramTerms.map(ftsPhrase).join(' OR ');
  return {
    query: String(query || '').trim(),
    terms,
    bm25Query,
    trigramTerms,
    trigramQuery
  };
}

function searchWikiDocsBm25(dataRoot, input: any = {}, config = {}) {
  return withDb(dataRoot, config, (db) => searchWikiDocsInDb(db, input));
}

function searchWikiDocsBm25Detailed(dataRoot, input: any = {}, config = {}) {
  return withDb(dataRoot, config, (db) => searchWikiDocsInDbDetailed(db, input));
}

function wikiSearchLayerPredicate(input: any = {}) {
  const rawOnly = input.rawOnly === true || String(input.layer || '').trim() === 'raw';
  const includeRaw = input.includeRaw === true || rawOnly;
  const includeSystem = input.includeSystem === true;
  if (rawOnly) return "AND d.layer = 'raw'";
  if (includeRaw && includeSystem) return '';
  if (includeRaw) return "AND d.layer IN ('wiki', 'raw')";
  if (includeSystem) return "AND d.layer <> 'raw'";
  return "AND d.layer = 'wiki'";
}

function bm25ScoreToRelevance(score) {
  const n = Number(score);
  if (!Number.isFinite(n)) return 0;
  const clamped = Math.max(-60, Math.min(60, n));
  return 1 / (1 + Math.exp(clamped));
}

function semanticDistanceToRelevance(distance) {
  const n = Number(distance);
  if (!Number.isFinite(n)) return 0;
  return 1 / (1 + Math.max(0, n));
}

function normalizeSemanticScoreThreshold(value, fallback = DEFAULT_WIKI_CONFIG.semanticScoreThreshold) {
  const n = Number(value);
  const base = Number.isFinite(n) ? n : Number(fallback);
  if (!Number.isFinite(base)) return DEFAULT_WIKI_CONFIG.semanticScoreThreshold;
  return Math.max(0, Math.min(1, base));
}

function semanticScoreThresholdFor(input: any = {}, cfg: any = {}) {
  const configured = input.semanticScoreThreshold ?? input.semantic_score_threshold ?? input.relevanceThreshold ?? cfg.semanticScoreThreshold;
  return normalizeSemanticScoreThreshold(configured);
}

function semanticRowDistance(row) {
  const raw = row?.distance ?? row?.score;
  const distance = Number(raw);
  return Number.isFinite(distance) ? Math.max(0, distance) : Number.POSITIVE_INFINITY;
}

function semanticRowRelevance(row) {
  return semanticDistanceToRelevance(semanticRowDistance(row));
}

function filterSemanticRowsByRelevance(rows, threshold) {
  const cutoff = normalizeSemanticScoreThreshold(threshold);
  return (Array.isArray(rows) ? rows : [])
    .map((row, index) => ({
      ...row,
      semantic_rank: index + 1,
      semantic_distance: semanticRowDistance(row),
      semantic_relevance: semanticRowRelevance(row)
    }))
    .filter((row) => cutoff <= 0 || row.semantic_relevance >= cutoff);
}

function groupSemanticChunkRowsByDoc(rows, limit) {
  const groups = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const docId = String(row?.doc_id || '').trim();
    if (!docId) continue;
    const existing = groups.get(docId) || {
      doc_id: docId,
      chunks: [],
      best: null
    };
    existing.chunks.push(row);
    if (!existing.best || Number(row.semantic_relevance || 0) > Number(existing.best.semantic_relevance || 0)) {
      existing.best = row;
    }
    groups.set(docId, existing);
  }
  return Array.from(groups.values())
    .map((group) => {
      const best = group.best || {};
      const chunkCount = group.chunks.length;
      const multiHitBoost = Math.min(0.08, Math.max(0, (chunkCount - 1) * 0.015));
      return {
        ...best,
        semantic_relevance: Math.min(1, Number(best.semantic_relevance || 0) + multiHitBoost),
        semantic_best_chunk_relevance: Number(best.semantic_relevance || 0),
        semantic_chunk_count: chunkCount,
        semantic_multi_hit_boost: multiHitBoost
      };
    })
    .sort((a, b) =>
      Number(b.semantic_relevance || 0) - Number(a.semantic_relevance || 0) ||
      Number(a.semantic_rank || 0) - Number(b.semantic_rank || 0) ||
      String(a.doc_id || '').localeCompare(String(b.doc_id || ''))
    )
    .slice(0, Math.max(1, Math.min(100, Number(limit || 20))))
    .map((row, index) => ({
      ...row,
      semantic_rank: index + 1
    }));
}

function reciprocalRankScore(rank, weight = 1) {
  const n = Math.max(1, Number(rank || 1));
  return Number(weight || 1) / (60 + n);
}

function normalizedSearchText(value) {
  return String(value || '').toLowerCase();
}

function fieldContainsAnyTerm(value, terms) {
  const haystack = normalizedSearchText(value);
  if (!haystack) return false;
  return (Array.isArray(terms) ? terms : []).some((term) => {
    const needle = normalizedSearchText(term).trim();
    return needle && haystack.includes(needle);
  });
}

function wikiDocSearchBoost(doc, query, terms) {
  const queryText = normalizedSearchText(query).trim();
  const title = normalizedSearchText(doc?.title);
  const pathValue = normalizedSearchText(doc?.path || doc?.source_uri);
  const tags = normalizedSearchText(doc?.tags_text);
  const summary = normalizedSearchText(doc?.summary);
  let boost = 0;

  if (queryText) {
    if (title && title.includes(queryText)) boost += 0.0035;
    if (pathValue && pathValue.includes(queryText)) boost += 0.0018;
    if (tags && tags.includes(queryText)) boost += 0.0025;
    if (summary && summary.includes(queryText)) boost += 0.0012;
  }
  if (fieldContainsAnyTerm(doc?.title, terms)) boost += 0.0018;
  if (fieldContainsAnyTerm(doc?.path || doc?.source_uri, terms)) boost += 0.0012;
  if (fieldContainsAnyTerm(doc?.tags_text, terms)) boost += 0.0015;
  if (fieldContainsAnyTerm(doc?.summary, terms)) boost += 0.0008;

  return Math.min(0.006, boost);
}

function sqlPlaceholders(values) {
  return (Array.isArray(values) ? values : []).map(() => '?').join(', ');
}

function hydrateSearchDocsInDb(db, docs) {
  const rows: any[] = Array.isArray(docs) ? docs.filter((doc) => doc && typeof doc === 'object') : [];
  const ids = uniqueTags(rows.map((doc) => String(doc?.id || '').trim()).filter(Boolean)).slice(0, 200);
  if (!ids.length) return rows;
  const placeholders = sqlPlaceholders(ids);
  const fullRows = db.prepare(`SELECT * FROM wiki_docs WHERE id IN (${placeholders})`).all(...ids);
  const fullById = new Map(fullRows.map((row) => [String(row.id || ''), rowToDoc(row)]));
  return rows.map((doc) => {
    const full: any = fullById.get(String(doc?.id || ''));
    return full ? { ...full, ...doc } : doc;
  });
}

function hydrateSearchDocs(dataRoot, docs, config = {}) {
  return withDb(dataRoot, config, (db) => hydrateSearchDocsInDb(db, docs));
}

function wikiGraphLayerPredicate(includeRaw, includeSystem, rawOnly = false) {
  if (rawOnly) return "d.layer = 'raw'";
  if (includeRaw) return "d.layer IN ('wiki', 'raw')";
  if (includeSystem) return "d.layer <> 'raw'";
  return "d.layer = 'wiki'";
}

function pushGraphCandidate(candidates, row, reason, fromPath, score) {
  if (!row?.id || row.status !== 'active') return;
  const key = String(row.id);
  const existing = candidates.get(key);
  const nextScore = Number(score || 0);
  if (existing && Number(existing.graph_score || 0) >= nextScore) return;
  candidates.set(key, {
    ...rowToDoc(row),
    graph_reason: reason,
    graph_from_path: fromPath,
    graph_score: nextScore
  });
}

function searchWikiDocsGraphCandidates(dataRoot, seedDocs, input: any = {}, config = {}) {
  const seeds = (Array.isArray(seedDocs) ? seedDocs : [])
    .filter((doc) => doc?.id && doc.status === 'active' && doc.layer === 'wiki')
    .slice(0, 12);
  if (!seeds.length) return { rows: [], debug: [], ms: 0 };
  const startedAt = Date.now();
  const includeSystem = input.includeSystem === true;
  const rawOnly = input.rawOnly === true || String(input.layer || '').trim() === 'raw';
  const includeRaw = input.includeRaw === true || rawOnly;
  const limit = Math.max(1, Math.min(60, Number(input.graphLimit || input.limit || 20)));
  const seedIds = uniqueTags(seeds.map((doc) => String(doc.id || '')).filter(Boolean));
  const seedPaths = uniqueTags(seeds.map((doc) => String(doc.path || '')).filter(Boolean));
  const seedPathById = new Map(seeds.map((doc) => [String(doc.id || ''), String(doc.path || '')]));
  const candidates = withDb(dataRoot, config, (db) => {
    const out = new Map();
    const idMarks = sqlPlaceholders(seedIds);
    const pathMarks = sqlPlaceholders(seedPaths);
    const layerPredicate = wikiGraphLayerPredicate(includeRaw, includeSystem, rawOnly);

    if (seedIds.length) {
      const outgoing = db.prepare(
        `SELECT ${WIKI_LIST_DOCS_METADATA_SELECT}, l.from_doc_id AS graph_seed_id, l.target_path AS graph_target_path
         FROM wiki_links l
         JOIN wiki_docs d ON d.id = l.to_doc_id OR (l.to_doc_id = '' AND d.path = l.target_path)
         WHERE l.from_doc_id IN (${idMarks}) AND d.status = 'active' AND ${layerPredicate}
         LIMIT ?`
      ).all(...seedIds, limit * 3);
      for (const row of outgoing) {
        pushGraphCandidate(out, row, 'outgoing_link', seedPathById.get(String(row.graph_seed_id || '')) || '', 1);
      }

      const evidence = db.prepare(
        `SELECT ${WIKI_LIST_DOCS_METADATA_SELECT}, seed.wiki_doc_id AS graph_seed_id, seed.raw_path AS graph_raw_path
         FROM wiki_source_links seed
         JOIN wiki_source_links sl ON sl.raw_path = seed.raw_path AND sl.wiki_doc_id != seed.wiki_doc_id
         JOIN wiki_docs d ON d.id = sl.wiki_doc_id
         WHERE seed.wiki_doc_id IN (${idMarks}) AND d.status = 'active' AND ${layerPredicate}
         LIMIT ?`
      ).all(...seedIds, limit * 3);
      for (const row of evidence) {
        pushGraphCandidate(out, row, 'shared_evidence_source', seedPathById.get(String(row.graph_seed_id || '')) || '', 0.85);
      }
    }

    if (seedPaths.length) {
      const incoming = db.prepare(
        `SELECT ${WIKI_LIST_DOCS_METADATA_SELECT}, l.target_path AS graph_target_path
         FROM wiki_links l
         JOIN wiki_docs d ON d.id = l.from_doc_id
         WHERE l.target_path IN (${pathMarks}) AND d.status = 'active' AND ${layerPredicate}
         LIMIT ?`
      ).all(...seedPaths, limit * 3);
      for (const row of incoming) {
        pushGraphCandidate(out, row, 'incoming_link', String(row.graph_target_path || ''), 0.9);
      }
    }

    const seedTags = uniqueTags(seeds.flatMap((doc) => tagsFromRow(doc))).slice(0, 8);
    if (seedTags.length && seedIds.length) {
      const tagSql = `SELECT ${WIKI_LIST_DOCS_METADATA_SELECT} FROM wiki_docs d
        WHERE d.status = 'active' AND ${layerPredicate}
          AND d.id NOT IN (${idMarks}) AND lower(d.tags_text) LIKE ?
        ORDER BY d.updated_at DESC, d.path ASC LIMIT ?`;
      for (const tag of seedTags) {
        const tagText = String(tag || '').trim().toLowerCase();
        if (tagText.length < 2) continue;
        const tagged = db.prepare(tagSql).all(...seedIds, `%${tagText}%`, Math.max(3, Math.ceil(limit / 2)));
        for (const row of tagged) {
          pushGraphCandidate(out, row, 'shared_tag', tagText, 0.55);
        }
      }
    }

    for (const seed of seeds) out.delete(String(seed.id || ''));
    return Array.from(out.values())
      .sort((a, b) => Number(b.graph_score || 0) - Number(a.graph_score || 0) || String(a.path || '').localeCompare(String(b.path || '')))
      .slice(0, limit);
  });
  return {
    rows: candidates,
    debug: candidates.slice(0, 20).map((row, index) => ({
      rank: index + 1,
      path: row.path,
      title: row.title,
      reason: row.graph_reason,
      fromPath: row.graph_from_path,
      score: Number(row.graph_score || 0)
    })),
    ms: Date.now() - startedAt
  };
}

async function searchWikiDocs(dataRoot, input: any = {}, config = {}) {
  const startedAt = Date.now();
  const cfg = normalizeConfig(config);
  const query = String(input.query || '').trim();
  const limit = Math.max(1, Math.min(100, Number(input.limit || input.bm25Limit || cfg.bm25Limit || 20)));
  const candidateLimit = Math.max(limit, Math.min(100, Number(input.candidateLimit || input.retrievalLimit || Math.max(50, limit * 5))));
  const includeSystem = input.includeSystem === true;
  const rawOnly = input.rawOnly === true || String(input.layer || '').trim() === 'raw';
  const includeRaw = input.includeRaw === true || rawOnly;
  const bm25StartedAt = Date.now();
  const bm25Detailed = searchWikiDocsBm25Detailed(dataRoot, { ...input, limit: candidateLimit, includeRaw, includeSystem, rawOnly }, cfg);
  const bm25Ms = Date.now() - bm25StartedAt;
  const bm25Rows = Array.isArray(bm25Detailed.bm25Rows) ? bm25Detailed.bm25Rows : bm25Detailed.rows;
  const trigramRows = Array.isArray(bm25Detailed.trigramRows) ? bm25Detailed.trigramRows : [];
  const merged = new Map();
  const addCandidate = (doc, source, rank, rawScore = 0) => {
    if (!doc?.id || doc.status !== 'active') return;
    if (rawOnly && doc.layer !== 'raw') return;
    if (doc.layer === 'raw' && !includeRaw) return;
    if (doc.layer !== 'wiki' && doc.layer !== 'raw' && !includeSystem) return;
    const key = doc.id;
    const existing = merged.get(key) || {
      ...doc,
      search_score: 0,
      search_rrf_score: 0,
      search_sources: [],
      search_rank_details: {},
      search_raw_scores: {}
    };
    const sourceWeight = source === 'semantic' ? 0.9 : source === 'trigram' ? 0.7 : source === 'graph' ? 0.35 : 1;
    const sourceRank = Math.max(1, Number(rank || 1));
    existing.search_rrf_score += reciprocalRankScore(sourceRank, sourceWeight);
    existing.search_score = Number(existing.search_rrf_score || 0);
    existing.search_rank_details[source] = existing.search_rank_details[source]
      ? Math.min(Number(existing.search_rank_details[source]), sourceRank)
      : sourceRank;
    existing.search_raw_scores[source] = Number(rawScore || 0);
    if (!existing.search_sources.includes(source)) existing.search_sources.push(source);
    if (source === 'semantic') {
      for (const [field, value] of Object.entries(doc || {})) {
        if (String(field).startsWith('semantic_')) existing[field] = value;
      }
    }
    merged.set(key, existing);
  };
  bm25Rows.forEach((doc, index) => addCandidate(doc, 'bm25', index + 1, bm25ScoreToRelevance(doc.score)));
  trigramRows.forEach((doc, index) => addCandidate(doc, 'trigram', index + 1, bm25ScoreToRelevance(doc.score)));

  const semanticDebug = [];
  let semanticCandidateCount = 0;
  let semanticRawCandidateCount = 0;
  let semanticFilteredCount = 0;
  let semanticCandidateLimit = 0;
  const semanticScoreThreshold = semanticScoreThresholdFor(input, cfg);
  const vectorSyncedCount = Number(bm25Detailed?.debug?.vectorSyncedCount || 0);
  let semanticMs = 0;
  if (query && !rawOnly && vectorSyncedCount > 0 && cfg.semanticSearchEnabled !== false && input.semantic !== false && isWikiEmbeddingEnabled(cfg)) {
    const semanticStartedAt = Date.now();
    try {
      const configuredSemanticLimit = Number(input.semanticLimit || cfg.semanticLimit || 0);
      semanticCandidateLimit = Math.max(
        limit,
        Number.isFinite(configuredSemanticLimit) && configuredSemanticLimit > 0
          ? configuredSemanticLimit
          : Math.min(candidateLimit, 40)
      );
      const semanticChunkLimit = Math.max(semanticCandidateLimit, Math.min(100, semanticCandidateLimit * 3));
      const semanticRows = await searchWikiVectorDocs(dataRoot, query, {
        limit: Math.max(1, Math.min(100, semanticChunkLimit)),
        cacheVersion: bm25Detailed?.debug?.indexVersion || '',
        embeddingConfig: cfg
      });
      semanticRawCandidateCount = semanticRows.length;
      const filteredSemanticRows = filterSemanticRowsByRelevance(semanticRows, semanticScoreThreshold);
      const groupedSemanticRows = groupSemanticChunkRowsByDoc(filteredSemanticRows, semanticCandidateLimit);
      semanticCandidateCount = groupedSemanticRows.length;
      semanticFilteredCount = Math.max(0, semanticRawCandidateCount - filteredSemanticRows.length);
      semanticDebug.push(...semanticRows.slice(0, 20).map((row, index) => {
        const distance = semanticRowDistance(row);
        const relevance = semanticDistanceToRelevance(distance);
        return {
          rank: index + 1,
          chunk_id: row.chunk_id || '',
          doc_id: row.doc_id || '',
          chunk_index: Number(row.chunk_index || 0),
          start_offset: Number(row.start_offset || 0),
          end_offset: Number(row.end_offset || 0),
          indexed_revision: Number(row.indexed_revision || 0),
          distance,
          score: relevance,
          threshold: semanticScoreThreshold,
          accepted: relevance >= semanticScoreThreshold
        };
      }));
      const docs = withDb(dataRoot, cfg, (db) => groupedSemanticRows
        .map((semanticRow) => ({
          semanticRow,
          doc: semanticRow.doc_id ? getDocById(db, semanticRow.doc_id) : null
        }))
        .filter((row) =>
          row.doc &&
          row.doc.status === 'active' &&
          Number(row.semanticRow.indexed_revision || 0) === Number(row.doc.revision || 0)
        )
        .map((row) => ({
          ...row,
          doc: {
            ...rowToDoc(row.doc),
            semantic_chunk_id: String(row.semanticRow.chunk_id || ''),
            semantic_chunk_index: Number(row.semanticRow.chunk_index || 0),
            semantic_start_offset: Number(row.semanticRow.start_offset || 0),
            semantic_end_offset: Number(row.semanticRow.end_offset || 0),
            semantic_indexed_revision: Number(row.semanticRow.indexed_revision || 0),
            semantic_chunk_count: Number(row.semanticRow.semantic_chunk_count || 1),
            semantic_best_chunk_relevance: Number(row.semanticRow.semantic_best_chunk_relevance || row.semanticRow.semantic_relevance || 0),
            semantic_multi_hit_boost: Number(row.semanticRow.semantic_multi_hit_boost || 0)
          }
        })));
      docs.forEach(({ doc, semanticRow }) => {
        addCandidate(doc, 'semantic', semanticRow.semantic_rank || 1, semanticRow.semantic_relevance);
      });
    } catch (err) {
      semanticDebug.push({ error: err.message });
      // Semantic search is optional; BM25 remains authoritative fallback.
    } finally {
      semanticMs = Date.now() - semanticStartedAt;
    }
  }

  let graphDebug = [];
  let graphCandidateCount = 0;
  let graphMs = 0;
  if (query && input.graph !== false && merged.size > 0 && !rawOnly) {
    const graph = searchWikiDocsGraphCandidates(
      dataRoot,
      Array.from(merged.values()),
      { ...input, limit: Math.max(limit, Math.min(40, candidateLimit)) },
      cfg
    );
    graphDebug = graph.debug;
    graphCandidateCount = graph.rows.length;
    graphMs = graph.ms;
    graph.rows.forEach((doc, index) => addCandidate(doc, 'graph', index + 1, Number(doc.graph_score || 0)));
  }

  const terms = Array.isArray(bm25Detailed?.debug?.terms) ? bm25Detailed.debug.terms : [];
  let rerankDebug: any = { enabled: false };
  let rerankMs = 0;
  const mergeStartedAt = Date.now();
  const rankedCandidates = Array.from(merged.values())
    .map((doc) => {
      const boost = wikiDocSearchBoost(doc, query, terms);
      const multiSourceBoost = Math.min(0.006, Math.max(0, (doc.search_sources.length - 1) * 0.003));
      const finalScore = Number(doc.search_rrf_score || 0) + boost + multiSourceBoost;
      return {
        ...doc,
        search_score: finalScore,
        rerank_score: finalScore,
        rerank_applied: false,
        search_boost: boost,
        search_multi_source_boost: multiSourceBoost
      };
    })
    .sort((a, b) => b.search_score - a.search_score || String(a.path || '').localeCompare(String(b.path || '')));

  let hits = rankedCandidates;
  if (query && isWikiRerankEnabled(cfg) && rankedCandidates.length > 1) {
    const rerankStartedAt = Date.now();
    try {
      const rerankCandidateLimit = Math.max(
        limit,
        Math.min(candidateLimit, Number(cfg.rerankCandidateLimit || 24))
      );
      const rerankInput = hydrateSearchDocs(
        dataRoot,
        rankedCandidates.slice(0, Math.max(1, Math.min(100, rerankCandidateLimit))),
        cfg
      );
      const reranked = await rerankWikiDocs(dataRoot, query, rerankInput, { wiki: cfg });
      rerankDebug = reranked.debug || { enabled: true };
      const rerankedIds = new Set((Array.isArray(reranked.hits) ? reranked.hits : []).map((row) => String(row.id || '')));
      hits = [
        ...(Array.isArray(reranked.hits) ? reranked.hits : []),
        ...rankedCandidates.filter((row) => !rerankedIds.has(String(row.id || '')))
      ].sort((a, b) =>
        Number(b.rerank_score ?? b.search_score ?? 0) - Number(a.rerank_score ?? a.search_score ?? 0) ||
        Number(b.search_score || 0) - Number(a.search_score || 0) ||
        String(a.path || '').localeCompare(String(b.path || ''))
      );
    } catch (err) {
      rerankDebug = {
        enabled: true,
        error: err.message,
        fallback: 'search_score'
      };
    } finally {
      rerankMs = Date.now() - rerankStartedAt;
    }
  }

  hits = hydrateSearchDocs(dataRoot, hits.slice(0, limit), cfg);
  const mergeMs = Date.now() - mergeStartedAt;
  const totalMs = Date.now() - startedAt;

  if (input.debug === true) {
    const dbTimings = bm25Detailed?.debug?.timings && typeof bm25Detailed.debug.timings === 'object'
      ? bm25Detailed.debug.timings
      : {};
    return {
      hits,
      debug: {
        ...bm25Detailed.debug,
        candidateLimit,
        semanticCandidateLimit,
        semanticScoreThreshold,
        semanticRawCandidateCount,
        semanticFilteredCount,
        candidateCounts: {
          bm25: bm25Rows.length,
          trigram: trigramRows.length,
          semantic: semanticCandidateCount,
          graph: graphCandidateCount,
          rerank: Number(rerankDebug?.candidateCount || 0),
          merged: merged.size,
          returned: hits.length
        },
        timings: {
          total_ms: totalMs,
          bm25_total_ms: bm25Ms,
          fts_ms: Number(dbTimings.fts_ms || 0),
          trigram_ms: Number(dbTimings.trigram_ms || 0),
          semantic_ms: semanticMs,
          graph_ms: graphMs,
          rerank_ms: rerankMs,
          merge_ms: mergeMs,
          db_total_ms: Number(dbTimings.total_ms || 0)
        },
        semanticHits: semanticDebug,
        graphHits: graphDebug,
        rerank: rerankDebug,
        mergedHits: hits.map((row, index) => ({
          rank: index + 1,
          path: row.path,
          title: row.title,
          sources: row.search_sources,
          score: Number(row.search_score || 0),
          rerankScore: row.rerank_score == null ? null : Number(row.rerank_score),
          rerankModelScore: row.rerank_model_score == null ? null : Number(row.rerank_model_score),
          rrfScore: Number(row.search_rrf_score || 0),
          boost: Number(row.search_boost || 0),
          ranks: row.search_rank_details || {}
        }))
      }
    };
  }
  return hits;
}

function searchWikiDocsInDb(db, input: any = {}) {
  return searchWikiDocsInDbDetailed(db, input).rows;
}

function searchWikiDocsInDbDetailed(db, input: any = {}) {
  const startedAt = Date.now();
  const query = String(input.query || '').trim();
  const limit = Math.max(1, Math.min(100, Number(input.limit || input.bm25Limit || 20)));
  const search = buildWikiFtsSearch(query, { maxTerms: input.maxTerms || 16 });
  if (!query || !search.bm25Query) {
    return { rows: [], debug: { ...search, bm25Hits: [], trigramHits: [], timings: { total_ms: Date.now() - startedAt, fts_ms: 0, trigram_ms: 0 } } };
  }
  const layerPredicate = wikiSearchLayerPredicate(input);
  const indexVersionRow = db.prepare(
    `SELECT COUNT(*) AS count,
            COALESCE(MAX(updated_at), '') AS updated_at,
            COALESCE(MAX(vector_updated_at), '') AS vector_updated_at,
            COALESCE(SUM(CASE WHEN vector_status = 'synced' AND vector_indexed_revision = revision THEN 1 ELSE 0 END), 0) AS vector_synced_count
     FROM wiki_docs
     WHERE status = 'active' AND layer = 'wiki'`
  ).get();
  const indexVersion = [
    Number(indexVersionRow?.count || 0),
    String(indexVersionRow?.updated_at || ''),
    String(indexVersionRow?.vector_updated_at || '')
  ].join(':');

  const ftsStartedAt = Date.now();
  const bm25Rows = db.prepare(
    `SELECT ${WIKI_LIST_DOCS_METADATA_SELECT}, bm25(wiki_docs_fts, 0.0, 6.0, 3.0, 1.0, 1.0, 4.0) AS score
     FROM wiki_docs_fts
     JOIN wiki_docs d ON d.id = wiki_docs_fts.doc_id
     WHERE wiki_docs_fts MATCH @query AND d.status = 'active' ${layerPredicate}
     ORDER BY score ASC, CASE WHEN d.layer = 'wiki' THEN 0 WHEN d.layer = 'system' THEN 1 ELSE 2 END
     LIMIT @limit`
  ).all({ query: search.bm25Query, limit });
  const ftsMs = Date.now() - ftsStartedAt;

  let trigramRows = [];
  let trigramMs = 0;
  if (search.trigramQuery) {
    const trigramStartedAt = Date.now();
    trigramRows = db.prepare(
      `SELECT ${WIKI_LIST_DOCS_METADATA_SELECT}, bm25(wiki_docs_trigram_fts) AS score
       FROM wiki_docs_trigram_fts
       JOIN wiki_docs d ON d.id = wiki_docs_trigram_fts.doc_id
       WHERE wiki_docs_trigram_fts MATCH @query AND d.status = 'active' ${layerPredicate}
       ORDER BY score ASC, CASE WHEN d.layer = 'wiki' THEN 0 WHEN d.layer = 'system' THEN 1 ELSE 2 END
       LIMIT @limit`
    ).all({ query: search.trigramQuery, limit });
    trigramMs = Date.now() - trigramStartedAt;
  }
  const bm25Docs = bm25Rows.map((row) => rowToDoc({ ...row, search_match_type: 'bm25' }));
  const trigramDocs = trigramRows.map((row) => rowToDoc({ ...row, search_match_type: 'trigram' }));
  const seen = new Set();
  const rows = [];
  for (const row of [...bm25Docs, ...trigramDocs]) {
    const key = String(row?.id || row?.path || '').trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    rows.push(row);
    if (rows.length >= limit) break;
  }

  return {
    rows,
    bm25Rows: bm25Docs,
    trigramRows: trigramDocs,
    debug: {
      ...search,
      indexVersion,
      vectorSyncedCount: Number(indexVersionRow?.vector_synced_count || 0),
      timings: {
        total_ms: Date.now() - startedAt,
        fts_ms: ftsMs,
        trigram_ms: trigramMs
      },
      bm25Hits: bm25Rows.slice(0, 20).map((row, index) => ({
        rank: index + 1,
        path: row.path,
        title: row.title,
        score: Number(row.score || 0)
      })),
      trigramHits: trigramRows.slice(0, 20).map((row, index) => ({
        rank: index + 1,
        path: row.path,
        title: row.title,
        score: Number(row.score || 0)
      }))
    }
  };
}

function buildQueryRowsInDb(db, hits, cfg) {
  const detailedHits = hits
    .map((row) => getDocById(db, row.id || row.path))
    .filter((row) => row && row.status === 'active');
  const wikiHits = detailedHits.filter((row) => row.layer !== 'raw').slice(0, Number(cfg.queryMaxPages || 8));
  const rawHits = detailedHits.filter((row) => row.layer === 'raw').slice(0, 3);
  const hasEvidence = wikiHits.some((row) =>
    db.prepare('SELECT COUNT(*) AS n FROM wiki_evidence WHERE doc_id = ?').get(row.id).n > 0 ||
    /\n##\s+(Sources|Evidence)\b/i.test(row.body_markdown || '')
  );
  const contextRows = wikiHits.length && (hasEvidence || cfg.queryRawFallback === false)
    ? wikiHits
    : [...wikiHits, ...rawHits].slice(0, Number(cfg.queryMaxPages || 8));
  return {
    contextRows,
    wikiHits,
    rawHits,
    rawFallbackUsed: contextRows.some((row) => row.layer === 'raw')
  };
}

function citationFromRow(row) {
  return {
    path: row.path,
    title: row.title,
    type: row.type,
    layer: row.layer
  };
}

function normalizeQueryCitations(input, defaultCitations = []) {
  const defaultsByPath = new Map(defaultCitations.map((row) => [row.path, row]));
  const rows = Array.isArray(input) ? input : [];
  const citations = rows.map((row) => {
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
  if (provider !== 'fallback' && (!Array.isArray(citationInput) || citationInput.length === 0)) {
    throw new Error('invalid_query_response:citations_required');
  }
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
    limit: Number(input.limit || cfg.queryMaxPages || 8)
  }, cfg);
  return withDb(dataRoot, cfg, (db) => {
    const { contextRows, rawFallbackUsed } = buildQueryRowsInDb(db, hits, cfg);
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
      'search:bm25-semantic-merge',
      'context:wiki-first',
      rawFallbackUsed ? 'context:raw-fallback' : 'context:wiki-only',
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
  const queryText = idOrPath
    ? withDb(dataRoot, cfg, (db) => {
        const doc = getDocById(db, idOrPath);
        if (!doc) throw new Error(`wiki_doc_not_found:${idOrPath}`);
        return [doc.title, doc.summary, doc.body_text].filter(Boolean).join('\n\n');
      })
    : String(input.query || '').trim();
  if (!queryText) return [];
  if (!getWikiVectorSupportStatus(cfg).ok) {
    return searchWikiDocsBm25(dataRoot, { query: queryText, limit: Number(input.limit || cfg.bm25Limit || 20) }, cfg)
      .filter((row) => !idOrPath || (row.id !== idOrPath && row.path !== idOrPath));
  }
  try {
    const rows = await searchWikiVectorDocs(dataRoot, queryText, {
      limit: Number(input.limit || cfg.semanticLimit || 20),
      embeddingConfig: cfg
    });
    const filteredRows = filterSemanticRowsByRelevance(rows, semanticScoreThresholdFor(input, cfg));
    return withDb(dataRoot, cfg, (db) => filteredRows
      .map((row) => row.doc_id ? getDocById(db, row.doc_id) : getDocByPath(db, row.path))
      .filter((row) => row && row.status === 'active' && (!idOrPath || row.id !== idOrPath && row.path !== idOrPath))
      .map(rowToDoc));
  } catch {
    return searchWikiDocsBm25(dataRoot, { query: queryText, limit: Number(input.limit || cfg.bm25Limit || 20) }, cfg)
      .filter((row) => !idOrPath || (row.id !== idOrPath && row.path !== idOrPath));
  }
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

function kbZipError(code, detail = '') {
  const err: any = new Error(detail ? `${code}:${detail}` : String(code || 'kb_zip_error'));
  err.code = String(code || 'kb_zip_error');
  return err;
}

function assertSafeKbZipEntryName(value) {
  const entryName = String(value || '').trim().replaceAll('\\', '/');
  if (!entryName) throw kbZipError('kb_zip_entry_unsafe', 'empty');
  if (entryName.startsWith('/') || /^[A-Za-z]:/.test(entryName) || entryName.includes('\0')) {
    throw kbZipError('kb_zip_entry_unsafe', entryName);
  }
  const parts = entryName.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..')) {
    throw kbZipError('kb_zip_entry_unsafe', entryName);
  }
  if (path.posix.normalize(entryName) !== entryName) {
    throw kbZipError('kb_zip_entry_unsafe', entryName);
  }
  return entryName;
}

function assertKbDocPath(value) {
  const docPath = assertSafeWikiPath(value);
  if (!docPath.startsWith('raw/') && !docPath.startsWith('wiki/')) {
    throw kbZipError('kb_zip_doc_path_unsupported', docPath);
  }
  return docPath;
}

function writeZipArchive(zipPath, entries) {
  const targetPath = String(zipPath || '').trim();
  if (!targetPath) throw new Error('zip_path_required');
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const localParts = [];
  const centralParts = [];
  const seen = new Set();
  let offset = 0;
  for (const entry of entries) {
    const entryName = assertSafeKbZipEntryName(entry.name);
    if (seen.has(entryName)) throw kbZipError('kb_zip_entry_duplicate', entryName);
    seen.add(entryName);
    const nameBuffer = Buffer.from(entryName, 'utf8');
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data || ''), 'utf8');
    const compressed = zlib.deflateRawSync(data);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034B50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuffer.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuffer, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014B50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuffer.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuffer);
    offset += local.length + nameBuffer.length + compressed.length;
  }
  const centralOffset = offset;
  const centralBuffer = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054B50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuffer.length, 12);
  end.writeUInt32LE(centralOffset, 16);
  end.writeUInt16LE(0, 20);
  fs.writeFileSync(targetPath, Buffer.concat([...localParts, centralBuffer, end]));
}

function findZipEndOfCentralDirectory(buffer) {
  const min = Math.max(0, buffer.length - 22 - 0xFFFF);
  for (let offset = buffer.length - 22; offset >= min; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054B50) return offset;
  }
  throw kbZipError('kb_zip_invalid', 'missing_eocd');
}

function readZipArchive(zipPath) {
  const sourcePath = String(zipPath || '').trim();
  if (!sourcePath) throw new Error('zip_path_required');
  const buffer = fs.readFileSync(sourcePath);
  const eocd = findZipEndOfCentralDirectory(buffer);
  const entryCount = buffer.readUInt16LE(eocd + 10);
  const centralSize = buffer.readUInt32LE(eocd + 12);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  if (centralOffset + centralSize > buffer.length) throw kbZipError('kb_zip_invalid', 'central_directory_out_of_range');
  const entries = new Map();
  let offset = centralOffset;
  for (let index = 0; index < entryCount; index += 1) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014B50) {
      throw kbZipError('kb_zip_invalid', 'central_header_invalid');
    }
    const method = buffer.readUInt16LE(offset + 10);
    const expectedCrc = buffer.readUInt32LE(offset + 16);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const nameStart = offset + 46;
    const entryName = assertSafeKbZipEntryName(buffer.slice(nameStart, nameStart + nameLength).toString('utf8'));
    offset = nameStart + nameLength + extraLength + commentLength;
    if (entries.has(entryName)) throw kbZipError('kb_zip_entry_duplicate', entryName);
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034B50) {
      throw kbZipError('kb_zip_invalid', `local_header_invalid:${entryName}`);
    }
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.length) throw kbZipError('kb_zip_invalid', `entry_out_of_range:${entryName}`);
    const compressed = buffer.slice(dataStart, dataEnd);
    let data;
    if (method === 0) {
      data = compressed;
    } else if (method === 8) {
      data = zlib.inflateRawSync(compressed);
    } else {
      throw kbZipError('kb_zip_compression_unsupported', `${entryName}:${method}`);
    }
    if (data.length !== uncompressedSize) throw kbZipError('kb_zip_invalid', `size_mismatch:${entryName}`);
    if (crc32(data) !== expectedCrc) throw kbZipError('kb_zip_invalid', `crc_mismatch:${entryName}`);
    entries.set(entryName, data);
  }
  return entries;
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
    immutable: Number(row.immutable || 0) ? 1 : 0,
    sourceRevision: Number(row.source_revision || 1),
    contentHash: row.content_hash
  };
}

function exportKbZip(dataRoot, input: any = {}, config = {}) {
  const zipPath = String(input.zipPath || input.zip_path || '').trim();
  if (!zipPath) throw new Error('zip_path_required');
  return withDb(dataRoot, config, (db) => {
    const docs = db.prepare("SELECT * FROM wiki_docs WHERE status != 'archived' AND (path LIKE 'raw/%' OR path LIKE 'wiki/%') ORDER BY path").all();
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
  if (Number(manifest?.schemaVersion || 0) !== KB_ZIP_SCHEMA_VERSION) {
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
  const docPaths = new Set(manifest.docs.map(kbManifestDocPath));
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
  if (layer !== 'raw' && layer !== 'wiki') throw kbZipError('kb_zip_doc_layer_invalid', `${pathValue}:${layer}`);
  if (layer === 'raw' && !pathValue.startsWith('raw/')) throw kbZipError('kb_zip_doc_layer_invalid', `${pathValue}:raw`);
  if (layer === 'wiki' && !pathValue.startsWith('wiki/')) throw kbZipError('kb_zip_doc_layer_invalid', `${pathValue}:wiki`);
  return {
    layer,
    type: String(doc?.type || (layer === 'raw' ? 'source' : 'concept')).trim() || (layer === 'raw' ? 'source' : 'concept'),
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
    bodyMarkdown
  };
}

function createKbImportStats() {
  return {
    scanned: 0,
    rawImported: 0,
    rawUpdated: 0,
    wikiImported: 0,
    wikiUpdated: 0,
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
      sourceRevision: raw ? Number(raw.source_revision || 1) : Math.max(1, Number(row?.sourceRevision || row?.source_revision || 1) || 1),
      sourceHash: raw ? String(raw.content_hash || '') : String(row?.sourceHash || row?.source_hash || '').trim(),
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
  if (!doc || doc.layer !== 'wiki' || !Array.isArray(rows) || rows.length === 0) return;
  const now = isoNow();
  db.prepare('DELETE FROM wiki_source_links WHERE wiki_doc_id = ?').run(doc.id);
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
      raw_revision: Math.max(1, Number(raw?.source_revision || row?.rawRevision || row?.raw_revision || 1) || 1),
      raw_hash: String(raw?.content_hash || row?.rawHash || row?.raw_hash || ''),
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
  const conflictPolicy = normalizeKbImportConflictPolicy(input);
  const shouldCancel = typeof input.shouldCancel === 'function' ? input.shouldCancel : null;
  const onStatus = typeof input.onStatus === 'function' ? input.onStatus : null;
  const entries = readZipArchive(zipPath);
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
  const vectorSyncEnabled = shouldQueueVectorSyncForConfig(cfg);
  const importedPaths = [];
  const out = withDb(dataRoot, cfg, (db) => {
    const tx = db.transaction(() => {
      importKbFolderRows(db, manifest.folders);
      const rawByPath = new Map();
      let current = 0;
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
          } else if (existing.body_markdown === bodyMarkdown && existing.content_hash === sha256(bodyMarkdown)) {
            stats.skipped += 1;
            row = existing;
          } else {
            deleteDocRow(db, existing.id, true);
            row = insertDocRow(db, {
              ...inputDoc,
              immutable: 1,
              sourceRevision: Number(existing.source_revision || 1) + 1
            }, { vectorSyncEnabled: false });
            stats.rawUpdated += 1;
          }
        } else {
          row = insertDocRow(db, {
            ...inputDoc,
            immutable: 1,
            sourceRevision: Math.max(1, Number(doc?.sourceRevision || doc?.source_revision || 1) || 1)
          }, { vectorSyncEnabled: false });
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
        if (existing) {
          if (existing.layer !== 'wiki') throw kbZipError('kb_zip_layer_conflict', docPath);
          if (conflictPolicy === 'skip') {
            stats.skipped += 1;
            row = existing;
          } else {
            row = updateDocRow(db, existing.id, {
              ...inputDoc,
              claims,
              evidence
            }, { vectorSyncEnabled });
            stats.wikiUpdated += 1;
          }
        } else {
          row = insertDocRow(db, {
            ...inputDoc,
            claims,
            evidence
          }, { vectorSyncEnabled });
          stats.wikiImported += 1;
        }
        restoreSourceLinksForDoc(db, row, sourceLinksByPath.get(docPath), rawByPath);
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
      return { ok: true, zipPath, importedPaths, stats };
    });
    return tx();
  });
  scheduleVectorSyncDrain(dataRoot, { limit: Math.max(100, stats.wikiImported + stats.wikiUpdated + 1), delayMs: 25 }, cfg);
  return out;
}

async function retryVectorSyncQueue(dataRoot, input: any = {}, config = {}) {
  const cfg = normalizeConfig(config);
  return withVectorRetryLock(dataRoot, cfg, () => retryVectorSyncQueueUnlocked(dataRoot, input, cfg));
}

function markVectorSyncProcessed(db, row, processed) {
  db.prepare('DELETE FROM vector_sync_queue WHERE id = ?').run(row.id);
  processed.push(row.id);
}

function markVectorSyncFailed(db, row, err, failed) {
  const message = err && err.message ? err.message : String(err || 'vector_sync_failed');
  db.prepare(
    `UPDATE vector_sync_queue
     SET attempts = attempts + 1, last_error = ?, updated_at = ?
     WHERE id = ?`
  ).run(message.slice(0, 1000), isoNow(), row.id);
  if (row.op !== 'delete') {
    db.prepare("UPDATE wiki_docs SET vector_status = 'failed', updated_at = ? WHERE id = ?").run(isoNow(), row.doc_id);
  }
  failed.push({ id: row.id, error: message });
}

function markDocVectorSkipped(db, doc) {
  if (doc && doc.layer === 'wiki') {
    db.prepare("UPDATE wiki_docs SET vector_status = 'skipped', vector_updated_at = ?, vector_hash = '', vector_indexed_revision = 0 WHERE id = ?")
      .run(isoNow(), doc.id);
  }
}

async function retryVectorDeleteBatch(dataRoot, cfg, db, items, processed, failed) {
  if (!items.length) return;
  try {
    await deleteWikiVectorDocs(dataRoot, items.map((item) => item.row.doc_id), cfg);
    for (const item of items) {
      markDocVectorSkipped(db, item.doc);
      markVectorSyncProcessed(db, item.row, processed);
    }
  } catch (err) {
    if (items.length <= 1) {
      markVectorSyncFailed(db, items[0].row, err, failed);
      return;
    }
    const midpoint = Math.ceil(items.length / 2);
    await retryVectorDeleteBatch(dataRoot, cfg, db, items.slice(0, midpoint), processed, failed);
    await retryVectorDeleteBatch(dataRoot, cfg, db, items.slice(midpoint), processed, failed);
  }
}

async function retryVectorUpsertBatch(dataRoot, cfg, db, items, processed, failed) {
  if (!items.length) return;
  try {
    const out = await upsertWikiVectorDocs(dataRoot, items.map((item) => item.doc), cfg);
    const indexedRevisions = out.indexed_revisions || {};
    for (const item of items) {
      db.prepare(
        "UPDATE wiki_docs SET vector_status = 'synced', vector_updated_at = ?, vector_hash = '', vector_indexed_revision = ? WHERE id = ?"
      ).run(isoNow(), Number(indexedRevisions[item.doc.id] || item.doc.revision || 0) || 0, item.doc.id);
      markVectorSyncProcessed(db, item.row, processed);
    }
  } catch (err) {
    if (items.length <= 1) {
      markVectorSyncFailed(db, items[0].row, err, failed);
      return;
    }
    const midpoint = Math.ceil(items.length / 2);
    await retryVectorUpsertBatch(dataRoot, cfg, db, items.slice(0, midpoint), processed, failed);
    await retryVectorUpsertBatch(dataRoot, cfg, db, items.slice(midpoint), processed, failed);
  }
}

async function retryVectorSyncQueueBatchUnlocked(dataRoot, input: any = {}, config = {}) {
  const cfg = normalizeConfig(config);
  const limit = clampVectorSyncLimit(input.limit || 1000, 1000, 1000);
  const preferDocId = String(input.preferDocId || input.docId || '').trim();
  const db = openWikiDb(dataRoot, cfg);
  const preferredRows = preferDocId
    ? db.prepare('SELECT * FROM vector_sync_queue WHERE doc_id = ? LIMIT 1').all(preferDocId)
    : [];
  const rows = [
    ...preferredRows,
    ...db.prepare('SELECT * FROM vector_sync_queue WHERE doc_id != ? ORDER BY created_at LIMIT ?')
      .all(preferDocId, Math.max(0, limit - preferredRows.length))
  ].slice(0, limit);
  const support = getWikiVectorSupportStatus(cfg);
  if (!support.ok) {
    if (support.reason !== 'embedding_disabled') {
      return {
        ok: false,
        processed: 0,
        failed: 0,
        reason: support.reason || 'wiki_vector_unavailable',
        support,
        remaining: rows.length,
        errors: (support.errors || []).map((error) => ({ id: '', error }))
      };
    }
    for (const row of rows) {
      const doc = getDocById(db, row.doc_id);
      if (doc && doc.layer === 'wiki') {
        db.prepare("UPDATE wiki_docs SET vector_status = 'skipped', vector_updated_at = ?, vector_hash = '', vector_indexed_revision = 0 WHERE id = ?")
          .run(isoNow(), doc.id);
      }
      db.prepare('DELETE FROM vector_sync_queue WHERE id = ?').run(row.id);
    }
    return {
      ok: true,
      processed: rows.length,
      failed: 0,
      skipped: rows.length,
      support,
      reason: 'embedding_disabled',
      remaining: pendingVectorSyncCount(db),
      errors: []
    };
  }
  const processed = [];
  const failed = [];
  const deleteItems = [];
  const upsertItems = [];
  for (const row of rows) {
    try {
      const doc = getDocById(db, row.doc_id);
      if (row.op === 'delete' || !doc || doc.status !== 'active' || doc.layer !== 'wiki') {
        deleteItems.push({ row, doc });
        continue;
      }
      if (String(doc.vector_status || '') === 'synced' && Number(doc.vector_indexed_revision || 0) === Number(doc.revision || 0)) {
        markVectorSyncProcessed(db, row, processed);
        continue;
      }
      upsertItems.push({ row, doc });
    } catch (err) {
      markVectorSyncFailed(db, row, err, failed);
    }
  }
  await retryVectorDeleteBatch(dataRoot, cfg, db, deleteItems, processed, failed);
  await retryVectorUpsertBatch(dataRoot, cfg, db, upsertItems, processed, failed);
  return {
    ok: failed.length === 0,
    processed: processed.length,
    failed: failed.length,
    skipped: 0,
    support: getWikiVectorSupportStatus(cfg),
    remaining: pendingVectorSyncCount(db),
    errors: failed
  };
}

async function retryVectorSyncQueueUnlocked(dataRoot, input: any = {}, config = {}) {
  const cfg = normalizeConfig(config);
  const totalLimit = clampVectorSyncLimit(input.limit || 1000, 1000);
  const batchSize = Math.min(totalLimit, vectorSyncBatchSizeFor(input, cfg));
  const progressTotal = Math.max(0, Number(input.progressTotal ?? input.total ?? totalLimit) || 0);
  const aggregate: any = {
    ok: true,
    processed: 0,
    failed: 0,
    skipped: 0,
    support: getWikiVectorSupportStatus(cfg),
    errors: []
  };
  let lastProgress: any = {
    phase: 'syncing',
    current: 0,
    total: progressTotal,
    processed: 0,
    failed: 0,
    skipped: 0,
    remaining: progressTotal,
    batchSize
  };
  let preferDocId = String(input.preferDocId || input.docId || '').trim();
  while (aggregate.processed + aggregate.failed + aggregate.skipped < totalLimit) {
    const remainingLimit = totalLimit - aggregate.processed - aggregate.failed - aggregate.skipped;
    const batch = await retryVectorSyncQueueBatchUnlocked(dataRoot, {
      ...input,
      limit: Math.min(batchSize, remainingLimit),
      preferDocId
    }, cfg);
    const processed = Number(batch.processed || 0);
    const failed = Number(batch.failed || 0);
    const skipped = Number(batch.skipped || 0);
    aggregate.processed += processed;
    aggregate.failed += failed;
    aggregate.skipped += skipped;
    aggregate.support = batch.support || aggregate.support;
    aggregate.remaining = Number(batch.remaining || 0);
    if (batch.reason) aggregate.reason = batch.reason;
    if (Array.isArray(batch.errors)) aggregate.errors.push(...batch.errors);
    preferDocId = '';
    const touched = processed + failed + skipped;
    lastProgress = {
      phase: batch.ok ? 'syncing' : 'failed',
      current: aggregate.processed + aggregate.failed + aggregate.skipped,
      total: progressTotal,
      processed: aggregate.processed,
      failed: aggregate.failed,
      skipped: aggregate.skipped,
      remaining: aggregate.remaining,
      batchSize
    };
    emitVectorSyncProgress(input, lastProgress);
    throwIfVectorSyncCanceled(input);
    if (!batch.ok || failed > 0) {
      aggregate.ok = false;
      break;
    }
    if (touched === 0 || aggregate.remaining <= 0) break;
  }
  return {
    ok: aggregate.ok && aggregate.failed === 0,
    processed: aggregate.processed,
    failed: aggregate.failed,
    skipped: aggregate.skipped,
    support: aggregate.support,
    reason: aggregate.reason,
    remaining: aggregate.remaining || 0,
    progress: lastProgress,
    errors: aggregate.errors
  };
}

function vectorSupportUnavailableResult(input, support) {
  const progress = {
    phase: 'failed',
    current: 0,
    total: 0,
    processed: 0,
    failed: 0,
    skipped: 0,
    remaining: 0
  };
  emitVectorSyncProgress(input, progress);
  return {
    ok: false,
    processed: 0,
    failed: 0,
    reason: support.reason || 'wiki_vector_unavailable',
    support,
    progress,
    errors: (support.errors || []).map((error) => ({ id: '', error }))
  };
}

function skipVectorIndexWhenEmbeddingDisabled(dataRoot, input: any = {}, cfg: any = {}, support: any = {}) {
  const skipped = withDb(dataRoot, cfg, (db) => {
    const row = db.prepare("SELECT COUNT(*) AS n FROM wiki_docs WHERE status = 'active' AND layer = 'wiki'").get();
    db.prepare('DELETE FROM vector_sync_queue').run();
    db.prepare("UPDATE wiki_docs SET vector_status = CASE WHEN layer = 'wiki' THEN 'skipped' ELSE vector_status END, vector_hash = '', vector_indexed_revision = 0 WHERE status = 'active'").run();
    return Number(row.n || 0);
  });
  const progress = {
    phase: 'completed',
    current: skipped,
    total: skipped,
    processed: 0,
    failed: 0,
    skipped,
    remaining: 0
  };
  emitVectorSyncProgress(input, progress);
  return {
    ok: true,
    processed: 0,
    failed: 0,
    skipped,
    support,
    reason: 'embedding_disabled',
    progress,
    errors: []
  };
}

function queueVectorRepairCandidates(dataRoot, cfg: any = {}) {
  return withDb(dataRoot, cfg, (db) => {
    const stats = {
      scanned: 0,
      queued: 0,
      alreadySynced: 0,
      queueBefore: pendingVectorSyncCount(db),
      queueAfter: 0
    };
    const repairDocIds = [];
    const updatePending = db.prepare("UPDATE wiki_docs SET vector_status = 'pending', vector_hash = '', vector_indexed_revision = 0 WHERE id = ?");
    const rows = db.prepare(
      `SELECT *
       FROM wiki_docs
       WHERE status = 'active' AND layer = 'wiki'
       ORDER BY updated_at ASC`
    ).iterate();
    for (const doc of rows) {
      stats.scanned += 1;
      if (String(doc.vector_status || '') === 'synced' && Number(doc.vector_indexed_revision || 0) === Number(doc.revision || 0)) {
        stats.alreadySynced += 1;
        continue;
      }
      repairDocIds.push(String(doc.id || ''));
    }
    for (const docId of repairDocIds) {
      queueVectorSync(db, docId, 'upsert');
      updatePending.run(docId);
      stats.queued += 1;
    }
    stats.queueAfter = pendingVectorSyncCount(db);
    return stats;
  });
}

async function fullRebuildVectorIndexUnlocked(dataRoot, input: any = {}, cfg: any = {}, support: any = {}) {
  let resetResult: any = null;
  if (typeof resetWikiVectorIndex === 'function') {
    try {
      resetResult = await resetWikiVectorIndex(dataRoot, cfg);
    } catch (err) {
      return {
        ok: false,
        processed: 0,
        failed: 0,
        reason: 'wiki_vector_reset_failed',
        support,
        errors: [{ id: '', error: err && err.message ? err.message : String(err || 'wiki_vector_reset_failed') }]
      };
    }
  }
  const queued = withDb(dataRoot, cfg, (db) => {
    const row = db.prepare("SELECT COUNT(*) AS n FROM wiki_docs WHERE status = 'active' AND layer = 'wiki'").get();
    const now = isoNow();
    db.prepare('DELETE FROM vector_sync_queue').run();
    db.prepare(
      `INSERT INTO vector_sync_queue(id, doc_id, op, attempts, last_error, created_at, updated_at)
       SELECT 'vsq_' || lower(hex(randomblob(16))), id, 'upsert', 0, '', @created_at, @updated_at
       FROM wiki_docs
       WHERE status = 'active' AND layer = 'wiki'`
    ).run({ created_at: now, updated_at: now });
    db.prepare("UPDATE wiki_docs SET vector_status = CASE WHEN layer = 'wiki' THEN 'pending' ELSE 'skipped' END, vector_hash = '', vector_indexed_revision = 0 WHERE status = 'active'").run();
    return Number(row.n || 0);
  });
  emitVectorSyncProgress(input, {
    phase: 'queued',
    current: 0,
    total: queued,
    processed: 0,
    failed: 0,
    skipped: 0,
    remaining: queued,
    batchSize: vectorSyncBatchSizeFor(input, cfg),
    mode: 'full_rebuild'
  });
  throwIfVectorSyncCanceled(input);
  const out = await retryVectorSyncQueueUnlocked(dataRoot, {
    ...input,
    limit: queued,
    progressTotal: queued
  }, cfg);
  const current = Number(out.processed || 0) + Number(out.failed || 0) + Number(out.skipped || 0);
  const progress = {
    ...(out.progress || {}),
    phase: out.ok ? 'completed' : 'failed',
    current,
    total: queued,
    processed: Number(out.processed || 0),
    failed: Number(out.failed || 0),
    skipped: Number(out.skipped || 0),
    remaining: Number(out.remaining || 0),
    batchSize: vectorSyncBatchSizeFor(input, cfg),
    mode: 'full_rebuild'
  };
  emitVectorSyncProgress(input, progress);
  return { ...out, progress, reset: resetResult, fullRebuild: true };
}

async function repairVectorIndexUnlocked(dataRoot, input: any = {}, cfg: any = {}, support: any = {}) {
  const tableExists = typeof wikiVectorTableExists === 'function'
    ? await wikiVectorTableExists(dataRoot, cfg)
    : true;
  const dbStats = withDb(dataRoot, cfg, (db) => ({
    activeWiki: Number(db.prepare("SELECT COUNT(*) AS n FROM wiki_docs WHERE status = 'active' AND layer = 'wiki'").get().n || 0),
    syncedWiki: Number(db.prepare("SELECT COUNT(*) AS n FROM wiki_docs WHERE status = 'active' AND layer = 'wiki' AND vector_status = 'synced' AND vector_indexed_revision = revision").get().n || 0),
    queueTotal: pendingVectorSyncCount(db)
  }));
  if (!tableExists && dbStats.syncedWiki > 0) {
    const reasons = ['vector_table_missing_for_synced_docs'];
    const progress = {
      phase: 'full_rebuild_required',
      current: 0,
      total: dbStats.activeWiki,
      processed: 0,
      failed: 0,
      skipped: 0,
      remaining: dbStats.activeWiki,
      batchSize: vectorSyncBatchSizeFor(input, cfg),
      mode: 'repair'
    };
    emitVectorSyncProgress(input, progress);
    return {
      ok: true,
      processed: 0,
      failed: 0,
      skipped: 0,
      remaining: dbStats.activeWiki,
      support,
      progress,
      fullRebuildRequired: true,
      reasons,
      errors: []
    };
  }

  const repairStats = queueVectorRepairCandidates(dataRoot, cfg);
  const total = Math.max(0, Number(repairStats.queueAfter || 0));
  emitVectorSyncProgress(input, {
    phase: 'queued',
    current: 0,
    total,
    processed: 0,
    failed: 0,
    skipped: Number(repairStats.alreadySynced || 0),
    remaining: total,
    batchSize: vectorSyncBatchSizeFor(input, cfg),
    mode: 'repair',
    scanned: Number(repairStats.scanned || 0),
    queued: Number(repairStats.queued || 0)
  });
  throwIfVectorSyncCanceled(input);
  if (total <= 0) {
    const progress = {
      phase: 'completed',
      current: 0,
      total: 0,
      processed: 0,
      failed: 0,
      skipped: Number(repairStats.alreadySynced || 0),
      remaining: 0,
      batchSize: vectorSyncBatchSizeFor(input, cfg),
      mode: 'repair',
      scanned: Number(repairStats.scanned || 0),
      queued: 0
    };
    emitVectorSyncProgress(input, progress);
    return {
      ok: true,
      processed: 0,
      failed: 0,
      skipped: 0,
      remaining: 0,
      support,
      progress,
      repair: repairStats,
      errors: []
    };
  }
  const out = await retryVectorSyncQueueUnlocked(dataRoot, {
    ...input,
    limit: total,
    progressTotal: total
  }, cfg);
  const current = Number(out.processed || 0) + Number(out.failed || 0) + Number(out.skipped || 0);
  const progress = {
    ...(out.progress || {}),
    phase: out.ok ? 'completed' : 'failed',
    current,
    total,
    processed: Number(out.processed || 0),
    failed: Number(out.failed || 0),
    skipped: Number(out.skipped || 0),
    remaining: Number(out.remaining || 0),
    batchSize: vectorSyncBatchSizeFor(input, cfg),
    mode: 'repair',
    scanned: Number(repairStats.scanned || 0),
    queued: Number(repairStats.queued || 0)
  };
  emitVectorSyncProgress(input, progress);
  return { ...out, progress, repair: repairStats, fullRebuild: false };
}

async function rebuildVectorIndex(dataRoot, input: any = {}, config = {}) {
  const cfg = normalizeConfig(config);
  return withVectorRetryLock(dataRoot, cfg, async () => {
    const support = getWikiVectorSupportStatus(cfg);
    if (!support.ok) {
      if (support.reason !== 'embedding_disabled') return vectorSupportUnavailableResult(input, support);
      return skipVectorIndexWhenEmbeddingDisabled(dataRoot, input, cfg, support);
    }
    const forceFullRebuild = input.forceFullRebuild === true || input.force_full_rebuild === true || input.mode === 'full_rebuild';
    return forceFullRebuild
      ? fullRebuildVectorIndexUnlocked(dataRoot, input, cfg, support)
      : repairVectorIndexUnlocked(dataRoot, input, cfg, support);
  });
}

function wikiStats(dataRoot, config: any = {}) {
  const cfg = normalizeConfig(config);
  return withDb(dataRoot, cfg, (db) => {
    const byLayer = db.prepare('SELECT layer, COUNT(*) AS count FROM wiki_docs GROUP BY layer').all();
    const byType = db.prepare('SELECT type, COUNT(*) AS count FROM wiki_docs GROUP BY type').all();
    const vectorPending = db.prepare('SELECT COUNT(*) AS n FROM vector_sync_queue').get().n;
    const vectorFailed = db.prepare("SELECT COUNT(*) AS n FROM wiki_docs WHERE vector_status = 'failed'").get().n;
    const vectorQueue = vectorQueueSummary(db, cfg);
    return {
      byLayer,
      byType,
      vectorPending,
      vectorFailed,
      vectorQueue,
      vectorReindex: vectorReindexStatus(db, dataRoot, cfg, vectorQueue),
      vectorSupport: getWikiVectorSupportStatus(cfg),
      searchIndexRebuild: wikiSearchIndexStatus(dataRoot, cfg)
    };
  });
}

module.exports = {
  DEFAULT_WIKI_CONFIG,
  wikiDbPath,
  initWiki,
  createWikiDoc,
  updateWikiDoc,
  moveWikiDoc,
  moveWikiDocs,
  reorderWikiDocs,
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
  getWikiDoc,
  addRawSource,
  replaceRawSource,
  suggestSplit,
  materializeRawSourceWithLlm,
  searchWikiDocs,
  queryWiki,
  relatedWikiDocs,
  exportMarkdown,
  exportKbZip,
  importKbZip,
  retryVectorSyncQueue,
  rebuildVectorIndex,
  vectorSyncBatchSizeFor,
  wikiStats,
  slugify,
  sha256
};
