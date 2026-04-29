const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {
  wikiVectorHash,
  upsertWikiVectorDoc,
  deleteWikiVectorDoc,
  getWikiVectorSupportStatus,
  searchWikiVectorDocs
} = require('./wikiVectorStore');

let Database = null;
let sqliteLoadError = null;
try {
  Database = require('better-sqlite3');
} catch (err) {
  sqliteLoadError = err;
}

const DEFAULT_WIKI_CONFIG = Object.freeze({
  databaseFile: 'llm_wiki.sqlite',
  maxRawSourceChars: 40000,
  maxWikiPageChars: 40000,
  queryMaxPages: 8,
  bm25Limit: 20,
  semanticLimit: 20,
  semanticSearchEnabled: true,
  queryRawFallback: true,
  requireApprovalForWikiWrites: true,
  rawSourceEditMode: 'replace_row',
  writeQueryAnswers: 'manual',
  defaultQueryOutputFormat: 'markdown',
  vectorSyncMode: 'after_commit'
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

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function normalizeConfig(config = {}) {
  return { ...DEFAULT_WIKI_CONFIG, ...(asObject(config.wiki || config)) };
}

function wikiDbPath(dataRoot, config = {}) {
  const cfg = normalizeConfig(config);
  return path.join(String(dataRoot || ''), cfg.databaseFile || DEFAULT_WIKI_CONFIG.databaseFile);
}

function wikiAssetsDir(dataRoot) {
  return path.join(String(dataRoot || ''), 'wiki_assets');
}

function assertSqliteAvailable() {
  if (!Database) {
    const detail = sqliteLoadError && sqliteLoadError.message ? `:${sqliteLoadError.message}` : '';
    throw new Error(`wiki_sqlite_unavailable${detail}`);
  }
}

function openWikiDb(dataRoot, config = {}) {
  assertSqliteAvailable();
  fs.mkdirSync(String(dataRoot || ''), { recursive: true });
  fs.mkdirSync(wikiAssetsDir(dataRoot), { recursive: true });
  const db = new Database(wikiDbPath(dataRoot, config));
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  return db;
}

function normalizeBodyText(markdown) {
  return String(markdown || '')
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/```[^\n]*\n?/g, '').replace(/```/g, ''))
    .replace(/!\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2 $1')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '$1 $2')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 $2')
    .replace(/[#>*_`~-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function titleFromMarkdown(markdown, fallback = 'Untitled') {
  const m = String(markdown || '').match(/^#\s+(.+)$/m);
  return (m ? m[1] : fallback).trim() || fallback;
}

function slugify(value, fallback = 'untitled') {
  const text = String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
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
  if (type === 'overview') return assertSafeWikiPath('wiki/overview.md');
  if (type === 'source_summary') return assertSafeWikiPath(`wiki/sources/${slug}.md`);
  if (type === 'entity') return assertSafeWikiPath(`wiki/entities/${slug}.md`);
  if (type === 'synthesis') return assertSafeWikiPath(`wiki/syntheses/${slug}.md`);
  if (type === 'comparison') return assertSafeWikiPath(`wiki/comparisons/${slug}.md`);
  if (type === 'query') return assertSafeWikiPath(`wiki/queries/${slug}.md`);
  if (type === 'output') return assertSafeWikiPath(`wiki/outputs/${slug}.md`);
  if (type === 'schema') return assertSafeWikiPath('schema.md');
  if (type === 'index') return assertSafeWikiPath('index.md');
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

function splitTags(input) {
  if (Array.isArray(input)) return input.map((v) => String(v || '').trim()).filter(Boolean);
  if (typeof input === 'string') {
    return input.split(/[,\n]/).map((v) => v.trim()).filter(Boolean);
  }
  return [];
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

function buildDocInput(input = {}) {
  const title = String(input.title || titleFromMarkdown(input.body_markdown || input.bodyMarkdown, '') || 'Untitled').trim();
  const layer = String(input.layer || 'wiki').trim();
  const type = String(input.type || (layer === 'raw' ? 'source' : 'concept')).trim();
  const bodyMarkdown = String(input.body_markdown || input.bodyMarkdown || '');
  const bodyText = String(input.body_text || input.bodyText || normalizeBodyText(bodyMarkdown));
  const tags = splitTags(input.tags || input.tags_json || input.tagsText);
  const pathValue = normalizePath(input.path, title, layer, type);
  return {
    id: String(input.id || randomId('doc')),
    layer,
    type,
    path: pathValue,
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
    vector_status: String(input.vector_status || 'pending'),
    vector_updated_at: String(input.vector_updated_at || ''),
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
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE VIRTUAL TABLE IF NOT EXISTS wiki_docs_fts USING fts5(
  doc_id UNINDEXED,
  title,
  summary,
  body_text,
  tags_text,
  tokenize = "unicode61 tokenchars '_-./' remove_diacritics 2"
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
CREATE TABLE IF NOT EXISTS wiki_draft_sets (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL DEFAULT '',
  draft_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  summary TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT 'llm',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  approved_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS wiki_draft_changes (
  id TEXT PRIMARY KEY,
  draft_set_id TEXT NOT NULL,
  target_doc_id TEXT NOT NULL DEFAULT '',
  target_path TEXT NOT NULL,
  change_type TEXT NOT NULL,
  base_content_hash TEXT NOT NULL DEFAULT '',
  draft_title TEXT NOT NULL DEFAULT '',
  draft_summary TEXT NOT NULL DEFAULT '',
  draft_body_markdown TEXT NOT NULL DEFAULT '',
  draft_claims_json TEXT NOT NULL DEFAULT '[]',
  draft_evidence_json TEXT NOT NULL DEFAULT '[]',
  diff_markdown TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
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
CREATE TABLE IF NOT EXISTS wiki_lint_findings (
  id TEXT PRIMARY KEY,
  finding_type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info',
  doc_id TEXT,
  claim_id TEXT NOT NULL DEFAULT '',
  evidence_id TEXT NOT NULL DEFAULT '',
  target_path TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL,
  meta_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_wiki_docs_layer_type ON wiki_docs(layer, type);
CREATE INDEX IF NOT EXISTS idx_wiki_docs_path ON wiki_docs(path);
CREATE INDEX IF NOT EXISTS idx_wiki_links_from ON wiki_links(from_doc_id);
CREATE INDEX IF NOT EXISTS idx_wiki_links_target ON wiki_links(target_path);
CREATE INDEX IF NOT EXISTS idx_wiki_evidence_source ON wiki_evidence(source_path, source_revision);
`;
}

function initSchema(db) {
  db.exec(createSchemaSql());
}

function getDocByPath(db, docPath) {
  return db.prepare('SELECT * FROM wiki_docs WHERE path = ?').get(docPath);
}

function getDocById(db, id) {
  return db.prepare('SELECT * FROM wiki_docs WHERE id = ? OR path = ?').get(id, id);
}

function insertFts(db, doc) {
  db.prepare('DELETE FROM wiki_docs_fts WHERE doc_id = ?').run(doc.id);
  db.prepare(
    'INSERT INTO wiki_docs_fts(doc_id, title, summary, body_text, tags_text) VALUES (?, ?, ?, ?, ?)'
  ).run(doc.id, doc.title, doc.summary, doc.body_text, doc.tags_text);
}

function deleteFts(db, docId) {
  db.prepare('DELETE FROM wiki_docs_fts WHERE doc_id = ?').run(docId);
}

function appendEvent(db, eventType, docId, message, meta = {}) {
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
  const now = isoNow();
  db.prepare(
    `INSERT INTO vector_sync_queue(id, doc_id, op, attempts, last_error, created_at, updated_at)
     VALUES (@id, @doc_id, @op, 0, '', @created_at, @updated_at)`
  ).run({
    id: randomId('vsq'),
    doc_id: docId,
    op,
    created_at: now,
    updated_at: now
  });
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
    const source = sourceInfoForEvidence(db, sourcePath) || {};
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

function insertDocRow(db, input, options = {}) {
  const doc = buildDocInput(input);
  const now = isoNow();
  const row = {
    ...doc,
    created_at: options.createdAt || now,
    updated_at: options.updatedAt || now
  };
  db.prepare(
    `INSERT INTO wiki_docs(
      id, layer, type, path, title, source_uri, mime_type, output_format, body_markdown, body_text, summary,
      tags_json, tags_text, status, immutable, content_hash, source_revision, vector_hash, vector_status,
      vector_updated_at, revision, created_at, updated_at
    ) VALUES (
      @id, @layer, @type, @path, @title, @source_uri, @mime_type, @output_format, @body_markdown, @body_text, @summary,
      @tags_json, @tags_text, @status, @immutable, @content_hash, @source_revision, @vector_hash, @vector_status,
      @vector_updated_at, @revision, @created_at, @updated_at
    )`
  ).run(row);
  insertFts(db, row);
  rebuildLinks(db, row);
  rebuildClaimsAndEvidence(db, row, input.claims || input.draft_claims, input.evidence || input.draft_evidence);
  upsertAssets(db, row);
  queueVectorSync(db, row.id, 'upsert');
  appendEvent(db, 'doc_create', row.id, `Created ${row.path}`, { path: row.path, type: row.type });
  return row;
}

function updateDocRow(db, idOrPath, patch, options = {}) {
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
  const summary = Object.prototype.hasOwnProperty.call(patch, 'summary') ? String(patch.summary || '') : existing.summary;
  const tags = Object.prototype.hasOwnProperty.call(patch, 'tags') ? splitTags(patch.tags) : JSON.parse(existing.tags_json || '[]');
  const now = isoNow();
  const nextRevision = Number(existing.revision || 1) + 1;
  const row = {
    ...existing,
    title,
    body_markdown: bodyMarkdown,
    body_text: normalizeBodyText(bodyMarkdown),
    summary,
    tags_json: JSON.stringify(tags),
    tags_text: tags.join(' '),
    status: String(patch.status || existing.status || 'active'),
    content_hash: sha256(bodyMarkdown),
    revision: nextRevision,
    updated_at: now
  };
  db.prepare(
    `UPDATE wiki_docs SET
      title = @title, body_markdown = @body_markdown, body_text = @body_text, summary = @summary,
      tags_json = @tags_json, tags_text = @tags_text, status = @status, content_hash = @content_hash,
      revision = @revision, updated_at = @updated_at, vector_status = 'pending'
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
  insertFts(db, row);
  rebuildLinks(db, row);
  rebuildClaimsAndEvidence(db, row, patch.claims || patch.draft_claims, patch.evidence || patch.draft_evidence);
  upsertAssets(db, row);
  queueVectorSync(db, row.id, 'upsert');
  appendEvent(db, 'doc_update', row.id, `Updated ${row.path}`, { path: row.path, revision: nextRevision });
  return getDocById(db, row.id);
}

function deleteDocRow(db, idOrPath, hardDelete = true) {
  const existing = getDocById(db, idOrPath);
  if (!existing) throw new Error(`wiki_doc_not_found:${idOrPath}`);
  if (!hardDelete) {
    return updateDocRow(db, existing.id, { status: 'archived' }, { changeSummary: 'archive' });
  }
  db.prepare('DELETE FROM wiki_links WHERE from_doc_id = ?').run(existing.id);
  db.prepare('DELETE FROM wiki_claims WHERE doc_id = ?').run(existing.id);
  db.prepare('DELETE FROM wiki_evidence WHERE doc_id = ?').run(existing.id);
  db.prepare('DELETE FROM wiki_assets WHERE owner_doc_id = ?').run(existing.id);
  db.prepare('DELETE FROM wiki_docs WHERE id = ?').run(existing.id);
  deleteFts(db, existing.id);
  queueVectorSync(db, existing.id, 'delete');
  appendEvent(db, 'doc_delete', existing.id, `Deleted ${existing.path}`, { path: existing.path });
  return { ok: true, id: existing.id, path: existing.path };
}

function ensureSeedDoc(db, input) {
  const existing = getDocByPath(db, input.path);
  if (existing) return existing;
  return insertDocRow(db, input);
}

function schemaSeed() {
  return `# LLM Wiki Schema

## Role split

- Human curates raw sources, asks questions, approves risky splits or broad rewrites.
- LLM maintains wiki pages, overview, links, summaries, claims, evidence, index, and log.
- LLM never rewrites immutable raw sources.

## Page conventions

- Raw source path: raw/<slug>.md
- Overview path: wiki/overview.md
- Source summary path: wiki/sources/<slug>.md
- Concept path: wiki/concepts/<slug>.md
- Entity path: wiki/entities/<slug>.md
- Query page path: wiki/queries/<slug>.md
- Internal links use [[path]] or [[path|label]].

## Ingest workflow

1. Read one approved raw source unless batch mode is explicitly requested.
2. Discuss or record key takeaways.
3. Generate draft changes for source_summary, overview, concept, entity, synthesis, comparison pages.
4. Show a diff and wait for approval before committing broad wiki rewrites.
5. Add claim IDs and evidence IDs through Key Claims and Evidence sections.
6. Update index.md and append log.md.

## Query workflow

1. Read index.md first.
2. Search wiki pages before raw sources.
3. Cite wiki pages and raw sources.
4. Offer to save valuable answers as wiki/queries/<slug>.md.

## Lint workflow

- Check broken links, stale source hashes, contradictions, orphan pages, missing concepts, unsupported claims, and data gaps.
- Suggest follow-up questions and sources when evidence is missing.
`;
}

function rebuildIndexDoc(db) {
  const rows = db.prepare(
    `SELECT path, title, type, summary, updated_at FROM wiki_docs
     WHERE status = 'active' AND path NOT IN ('index.md')
     ORDER BY layer, type, path`
  ).all();
  const groups = new Map();
  for (const row of rows) {
    const key = row.type || 'other';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const lines = ['# Index', ''];
  for (const [type, items] of groups.entries()) {
    lines.push(`## ${type}`, '');
    for (const item of items) {
      lines.push(`- [[${item.path}]] - ${item.summary || item.title}. type=${item.type} updated=${item.updated_at}`);
    }
    lines.push('');
  }
  const existing = getDocByPath(db, 'index.md');
  if (existing) {
    return updateDocRow(db, existing.id, { body_markdown: lines.join('\n'), summary: 'Wiki catalog' }, { changeSummary: 'rebuild index' });
  }
  return insertDocRow(db, {
    layer: 'system',
    type: 'index',
    path: 'index.md',
    title: 'Index',
    summary: 'Wiki catalog',
    body_markdown: lines.join('\n')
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
  }, { changeSummary: `append log ${eventType}` });
}

function initWiki(dataRoot, config = {}) {
  const db = openWikiDb(dataRoot, config);
  try {
    initSchema(db);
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
      layer: 'wiki',
      type: 'overview',
      path: 'wiki/overview.md',
      title: 'Overview',
      summary: 'Current map of the wiki',
      body_markdown: `# Overview\n\n## Current Map\n\nNo raw sources have been ingested yet.\n\n## Main Syntheses\n\n- Unsupported / Needs source: Add raw sources and approve materialization drafts.\n\n## Important Entities\n\n\n## Open Questions\n\n- What should be ingested first?\n\n## Recent Changes\n\n- Wiki initialized.\n`
    });
    rebuildIndexDoc(db);
    return {
      ok: true,
      databaseFile: wikiDbPath(dataRoot, config),
      docs: db.prepare('SELECT COUNT(*) AS n FROM wiki_docs').get().n
    };
  } finally {
    db.close();
  }
}

function withDb(dataRoot, config, fn) {
  const db = openWikiDb(dataRoot, config);
  try {
    initSchema(db);
    return fn(db);
  } finally {
    db.close();
  }
}

function createWikiDoc(dataRoot, input, config = {}) {
  const cfg = normalizeConfig(config);
  const body = String(input?.body_markdown || input?.bodyMarkdown || '');
  const layer = String(input?.layer || 'wiki');
  if (layer !== 'raw' && body.length > Number(cfg.maxWikiPageChars || DEFAULT_WIKI_CONFIG.maxWikiPageChars)) {
    return { status: 'split_required', candidates: suggestSplit({ bodyMarkdown: body }) };
  }
  return withDb(dataRoot, config, (db) => {
    const tx = db.transaction(() => {
      const row = insertDocRow(db, input);
      rebuildIndexDoc(db);
      return row;
    });
    return tx();
  });
}

function updateWikiDoc(dataRoot, id, patch, config = {}) {
  const cfg = normalizeConfig(config);
  return withDb(dataRoot, config, (db) => {
    const existing = getDocById(db, id);
    if (!existing) throw new Error(`wiki_doc_not_found:${id}`);
    if (existing.layer === 'raw') throw new Error(`raw_source_immutable:${existing.path}`);
    const body = Object.prototype.hasOwnProperty.call(patch || {}, 'body_markdown')
      ? String(patch.body_markdown || '')
      : Object.prototype.hasOwnProperty.call(patch || {}, 'bodyMarkdown')
        ? String(patch.bodyMarkdown || '')
        : null;
    if (body != null && body.length > Number(cfg.maxWikiPageChars || DEFAULT_WIKI_CONFIG.maxWikiPageChars)) {
      return { status: 'split_required', candidates: suggestSplit({ bodyMarkdown: body }) };
    }
    const tx = db.transaction(() => {
      const row = updateDocRow(db, id, patch);
      rebuildIndexDoc(db);
      return row;
    });
    return tx();
  });
}

function deleteWikiDoc(dataRoot, id, config = {}) {
  return withDb(dataRoot, config, (db) => {
    const tx = db.transaction(() => {
      const out = deleteDocRow(db, id, true);
      rebuildIndexDoc(db);
      return out;
    });
    return tx();
  });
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

function listWikiDocs(dataRoot, filter = {}, config = {}) {
  return withDb(dataRoot, config, (db) => {
    const where = [];
    const params = {};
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
    const q = String(filter.query || '').trim().toLowerCase();
    if (q) {
      where.push('(lower(title) LIKE @q OR lower(path) LIKE @q OR lower(summary) LIKE @q OR lower(body_text) LIKE @q OR lower(tags_text) LIKE @q)');
      params.q = `%${q}%`;
    }
    const sql = `SELECT * FROM wiki_docs ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY updated_at DESC, path ASC LIMIT @limit`;
    params.limit = Math.max(1, Math.min(1000, Number(filter.limit || 500)));
    return db.prepare(sql).all(params).map(rowToDoc);
  });
}

function getWikiDoc(dataRoot, idOrPath, config = {}) {
  return withDb(dataRoot, config, (db) => {
    const doc = rowToDoc(getDocById(db, idOrPath));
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
    const findings = db.prepare(
      `SELECT * FROM wiki_lint_findings
       WHERE status = 'open' AND (doc_id = ? OR target_path = ?)
       ORDER BY severity DESC, finding_type, created_at DESC`
    ).all(doc.id, doc.path);
    return { ...doc, links, backlinks, claims, evidence, sourceEvidence, findings };
  });
}

function addRawSource(dataRoot, input = {}, config = {}) {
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

function suggestSplit(input = {}) {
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

function replaceRawSource(dataRoot, input = {}, config = {}) {
  const cfg = normalizeConfig(config);
  const nextBody = String(input.bodyMarkdown || input.body_markdown || '');
  if (nextBody.length > Number(cfg.maxRawSourceChars || DEFAULT_WIKI_CONFIG.maxRawSourceChars)) {
    return { status: 'split_required', candidates: suggestSplit({ bodyMarkdown: nextBody }) };
  }
  return withDb(dataRoot, config, (db) => {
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
        tags: (() => {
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
      rebuildIndexDoc(db);
      return { ...row, stale_docs: staleEvidence.length };
    });
    return tx();
  });
}

function simpleDiff(oldText, newText) {
  if (String(oldText || '') === String(newText || '')) return 'No changes.';
  const oldLines = String(oldText || '').split('\n');
  const newLines = String(newText || '').split('\n');
  const out = ['```diff'];
  const max = Math.max(oldLines.length, newLines.length);
  for (let i = 0; i < max; i += 1) {
    if (oldLines[i] === newLines[i]) {
      if (oldLines[i] != null) out.push(` ${oldLines[i]}`);
    } else {
      if (oldLines[i] != null) out.push(`-${oldLines[i]}`);
      if (newLines[i] != null) out.push(`+${newLines[i]}`);
    }
    if (out.length > 240) {
      out.push('... diff truncated ...');
      break;
    }
  }
  out.push('```');
  return out.join('\n');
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

function relatedWikiRowsInDb(db, query, limit, excludePaths = []) {
  const excluded = new Set(excludePaths.map(String));
  const rows = searchWikiDocsInDb(db, { query, limit: Math.max(limit * 2, limit + 4) })
    .filter((row) => row.layer === 'wiki' && row.status === 'active' && !excluded.has(row.path))
    .slice(0, limit);
  if (rows.length) return rows;
  return db.prepare(
    `SELECT * FROM wiki_docs
     WHERE layer = 'wiki' AND status = 'active'
     ORDER BY updated_at DESC, path ASC
     LIMIT ?`
  ).all(Math.max(limit * 2, limit + 4))
    .filter((row) => !excluded.has(row.path))
    .slice(0, limit);
}

function buildMaterializeContext(db, raw, cfg, input = {}) {
  const index = getDocByPath(db, 'index.md');
  const overview = getDocByPath(db, 'wiki/overview.md');
  const relatedQuery = String(input.relatedQuery || input.related_query || [
    raw.title,
    raw.summary,
    firstSentences(raw.body_markdown, 4)
  ].filter(Boolean).join('\n')).trim();
  const relatedLimit = Math.max(1, Math.min(12, Number(input.relatedLimit || input.related_limit || cfg.materializeRelatedLimit || 5)));
  const related = relatedWikiRowsInDb(db, relatedQuery, relatedLimit, [raw.path, 'wiki/overview.md']);
  return {
    trace: ['raw', 'index.md', 'wiki/overview.md', 'related-wiki'],
    raw: contextDoc(raw, Number(cfg.maxRawSourceChars || DEFAULT_WIKI_CONFIG.maxRawSourceChars)),
    index: contextDoc(index),
    overview: contextDoc(overview),
    related: related.map((row) => contextDoc(row)),
    indexRead: Boolean(index),
    overviewRead: Boolean(overview),
    relatedPaths: related.map((row) => row.path)
  };
}

function contextMeta(context) {
  return {
    trace: Array.isArray(context?.trace) ? context.trace : [],
    indexRead: Boolean(context?.indexRead),
    overviewRead: Boolean(context?.overviewRead),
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

function pickStructuredResponse(input = {}, label, keys) {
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

function normalizeDraftClaims(input, bodyMarkdown) {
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

function normalizeDraftEvidence(input, raw, bodyMarkdown) {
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

function assertSupportedDraftClaims(change) {
  if (change.path === 'wiki/overview.md' || change.path.startsWith('wiki/queries/')) return;
  const evidenceClaimIds = new Set(change.evidence.map((row) => row.claimId));
  for (const claim of change.claims) {
    if (String(claim.status || 'active') === 'unsupported') continue;
    if (!evidenceClaimIds.has(claim.claimId)) {
      throw new Error(`invalid_materialize_response:evidence_required:${change.path}:${claim.claimId}`);
    }
  }
}

function normalizeMaterializeResponse(responseValue, raw, context, cfg) {
  const response = asObject(responseValue);
  const rawChanges = Array.isArray(response.changes) ? response.changes : [];
  if (!rawChanges.length) throw new Error('invalid_materialize_response:changes_required');
  const seenPaths = new Set();
  const changes = rawChanges.map((rawChange) => {
    const change = asObject(rawChange);
    const targetPath = assertSafeWikiPath(String(valueByAliases(change, ['path', 'targetPath', 'target_path']) || '').trim());
    if (!targetPath.startsWith('wiki/')) throw new Error(`invalid_materialize_response:target_must_be_wiki:${targetPath}`);
    if (seenPaths.has(targetPath)) throw new Error(`invalid_materialize_response:duplicate_target:${targetPath}`);
    seenPaths.add(targetPath);
    const changeTypeValue = valueByAliases(change, ['changeType', 'change_type']);
    const changeType = String(changeTypeValue || '').trim();
    if (changeType && !new Set(['create', 'update', 'delete']).has(changeType)) {
      throw new Error(`invalid_materialize_response:change_type:${targetPath}`);
    }
    const bodyMarkdown = String(valueByAliases(change, ['bodyMarkdown', 'body_markdown', 'markdown']) || '').trim();
    if (changeType !== 'delete' && !bodyMarkdown) throw new Error(`invalid_materialize_response:body_required:${targetPath}`);
    if (bodyMarkdown.length > Number(cfg.maxWikiPageChars || DEFAULT_WIKI_CONFIG.maxWikiPageChars)) {
      throw new Error(`wiki_page_too_large:${targetPath}`);
    }
    const claims = normalizeDraftClaims(valueByAliases(change, ['claims', 'draftClaims', 'draft_claims']), bodyMarkdown);
    const evidence = normalizeDraftEvidence(valueByAliases(change, ['evidence', 'draftEvidence', 'draft_evidence']), raw, bodyMarkdown);
    const normalized = {
      path: targetPath,
      changeType: changeType || undefined,
      title: String(valueByAliases(change, ['title']) || titleFromMarkdown(bodyMarkdown, targetPath)),
      summary: String(valueByAliases(change, ['summary']) || firstSentences(bodyMarkdown, 1)),
      bodyMarkdown,
      claims,
      evidence
    };
    assertSupportedDraftClaims(normalized);
    return normalized;
  });
  const overviewCount = changes.filter((change) => change.path === 'wiki/overview.md').length;
  if (overviewCount > 1) throw new Error('invalid_materialize_response:multiple_overview_changes');
  return {
    summary: String(response.summary || `Materialize ${raw.title}`).trim(),
    changes,
    context
  };
}

function fallbackMaterializeResponse(raw) {
  const slug = slugify(raw.title || raw.path);
  const summaryPath = `wiki/sources/${slug}.md`;
  const summaryText = firstSentences(raw.body_markdown, 3);
  const sourceClaimId = `claim-${slug}-source`;
  const sourceEvidenceId = `ev-${slug}-source`;
  const conceptClaimId = `claim-${slug}-concept`;
  const conceptEvidenceId = `ev-${slug}-concept`;
  const quoteLength = Math.min(String(raw.body_text || '').length, 240);
  const sourceSummaryBody = `# ${raw.title}

## Summary

${summaryText || 'No summary available.'}

## Key Claims

- [claim:${sourceClaimId}] ${summaryText || `${raw.title} should be reviewed.`}

## Evidence

- [evidence:${sourceEvidenceId}] supports ${sourceClaimId}: [[${raw.path}|${raw.title}]], locator="body", quote_offset=0, quote_length=${quoteLength}.

## Related

- [[wiki/overview.md]]
- [[wiki/concepts/immutable-raw-sources.md]]
`;
  const conceptBody = `# Immutable Raw Sources

## Summary

Raw sources should remain immutable so wiki pages can compound around stable evidence.

## Key Claims

- [claim:${conceptClaimId}] LLM wiki systems should keep raw sources immutable and attach claims to stable evidence.

## Evidence

- [evidence:${conceptEvidenceId}] supports ${conceptClaimId}: [[${raw.path}|${raw.title}]], locator="body", quote_offset=0, quote_length=${quoteLength}.

## Related

- [[${summaryPath}|${raw.title}]]
- [[wiki/overview.md]]
`;
  return {
    summary: `Materialize ${raw.title}`,
    changes: [
      {
        path: summaryPath,
        type: 'source_summary',
        title: raw.title,
        summary: summaryText,
        bodyMarkdown: sourceSummaryBody,
        claims: [{ claimId: sourceClaimId, text: summaryText || `${raw.title} should be reviewed.`, type: 'assertion', confidence: 0.8 }],
        evidence: [{
          claimId: sourceClaimId,
          evidenceId: sourceEvidenceId,
          sourcePath: raw.path,
          sourceRevision: raw.source_revision,
          sourceHash: raw.content_hash,
          locator: 'body',
          quoteOffset: 0,
          quoteLength,
          quote: String(raw.body_text || '').slice(0, quoteLength),
          usageType: 'evidence',
          confidence: 0.8
        }]
      },
      {
        path: 'wiki/concepts/immutable-raw-sources.md',
        type: 'concept',
        title: 'Immutable Raw Sources',
        summary: 'Raw sources remain immutable and wiki pages carry derived synthesis.',
        bodyMarkdown: conceptBody,
        claims: [{ claimId: conceptClaimId, text: 'LLM wiki systems should keep raw sources immutable and attach claims to stable evidence.', type: 'assertion', confidence: 0.8 }],
        evidence: [{
          claimId: conceptClaimId,
          evidenceId: conceptEvidenceId,
          sourcePath: raw.path,
          sourceRevision: raw.source_revision,
          sourceHash: raw.content_hash,
          locator: 'body',
          quoteOffset: 0,
          quoteLength,
          quote: String(raw.body_text || '').slice(0, quoteLength),
          usageType: 'evidence',
          confidence: 0.8
        }]
      },
      {
        path: 'wiki/overview.md',
        type: 'overview',
        title: 'Overview',
        summary: 'Current map of the wiki',
        bodyMarkdown: `# Overview

## Current Map

- [[${summaryPath}|${raw.title}]]
- [[wiki/concepts/immutable-raw-sources.md]]

## Main Syntheses

- Raw sources stay immutable while wiki pages accumulate synthesized claims.

## Recent Changes

- Drafted materialization for [[${raw.path}|${raw.title}]].
`,
        claims: [],
        evidence: []
      }
    ]
  };
}

function createDraftSet(db, input = {}) {
  const now = isoNow();
  const draftSet = {
    id: randomId('draft'),
    job_id: String(input.jobId || input.job_id || ''),
    draft_type: String(input.draftType || input.draft_type || 'materialize'),
    status: 'draft',
    summary: String(input.summary || ''),
    created_by: String(input.createdBy || input.created_by || 'llm'),
    created_at: now,
    updated_at: now,
    approved_at: ''
  };
  db.prepare(
    `INSERT INTO wiki_draft_sets(id, job_id, draft_type, status, summary, created_by, created_at, updated_at, approved_at)
     VALUES (@id, @job_id, @draft_type, @status, @summary, @created_by, @created_at, @updated_at, @approved_at)`
  ).run(draftSet);
  const insertChange = db.prepare(
    `INSERT INTO wiki_draft_changes(
      id, draft_set_id, target_doc_id, target_path, change_type, base_content_hash, draft_title,
      draft_summary, draft_body_markdown, draft_claims_json, draft_evidence_json, diff_markdown,
      status, created_at, updated_at
    ) VALUES (
      @id, @draft_set_id, @target_doc_id, @target_path, @change_type, @base_content_hash, @draft_title,
      @draft_summary, @draft_body_markdown, @draft_claims_json, @draft_evidence_json, @diff_markdown,
      @status, @created_at, @updated_at
    )`
  );
  for (const change of Array.isArray(input.changes) ? input.changes : []) {
    const existing = getDocByPath(db, change.path || change.target_path);
    const body = String(change.bodyMarkdown || change.body_markdown || '');
    insertChange.run({
      id: randomId('change'),
      draft_set_id: draftSet.id,
      target_doc_id: existing?.id || '',
      target_path: String(change.path || change.target_path || ''),
      change_type: String(change.changeType || change.change_type || (existing ? 'update' : 'create')),
      base_content_hash: existing?.content_hash || '',
      draft_title: String(change.title || ''),
      draft_summary: String(change.summary || ''),
      draft_body_markdown: body,
      draft_claims_json: JSON.stringify(change.claims || []),
      draft_evidence_json: JSON.stringify(change.evidence || []),
      diff_markdown: simpleDiff(existing?.body_markdown || '', body),
      status: 'pending',
      created_at: now,
      updated_at: now
    });
  }
  appendEvent(db, 'draft_create', draftSet.id, `Created draft ${draftSet.id}`, {
    draft_type: draftSet.draft_type,
    ...asObject(input.meta)
  });
  return draftSet;
}

function materializeDraftForRaw(dataRoot, input = {}, config = {}) {
  const cfg = normalizeConfig(config);
  return withDb(dataRoot, cfg, (db) => {
    const tx = db.transaction(() => {
      const raw = getDocById(db, input.rawDocId || input.raw_doc_id || input.id || input.path);
      if (!raw || raw.layer !== 'raw') throw new Error('raw_source_required');
      const context = buildMaterializeContext(db, raw, cfg, input);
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
      const response = picked.response || fallbackMaterializeResponse(raw);
      const materialized = normalizeMaterializeResponse(response, raw, context, cfg);
      const draft = createDraftSet(db, {
        draftType: 'materialize',
        summary: materialized.summary || `Materialize ${raw.title}`,
        createdBy: picked.provider,
        changes: materialized.changes,
        meta: {
          provider: picked.provider,
          context: contextMeta(context)
        }
      });
      return {
        ...getDraftSet(db, draft.id),
        provider: picked.provider,
        context: contextMeta(context)
      };
    });
    return tx();
  });
}

function listDraftSets(dataRoot, filter = {}, config = {}) {
  return withDb(dataRoot, config, (db) => {
    const status = String(filter.status || '').trim();
    const rows = status
      ? db.prepare('SELECT * FROM wiki_draft_sets WHERE status = ? ORDER BY updated_at DESC').all(status)
      : db.prepare('SELECT * FROM wiki_draft_sets ORDER BY updated_at DESC LIMIT ?').all(Math.max(1, Math.min(500, Number(filter.limit || 200))));
    return rows.map((row) => ({
      ...row,
      change_count: db.prepare('SELECT COUNT(*) AS n FROM wiki_draft_changes WHERE draft_set_id = ?').get(row.id).n
    }));
  });
}

function getDraftSet(db, id) {
  const set = db.prepare('SELECT * FROM wiki_draft_sets WHERE id = ?').get(id);
  if (!set) return null;
  const changes = db.prepare('SELECT * FROM wiki_draft_changes WHERE draft_set_id = ? ORDER BY created_at, target_path').all(id);
  return { ...set, changes };
}

function getWikiDraft(dataRoot, id, config = {}) {
  return withDb(dataRoot, config, (db) => getDraftSet(db, id));
}

function parseJsonArray(text) {
  try {
    const parsed = JSON.parse(String(text || '[]'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function approveDraft(dataRoot, input = {}, config = {}) {
  const cfg = normalizeConfig(config);
  return withDb(dataRoot, config, (db) => {
    const draftId = String(input.id || input.draftSetId || '').trim();
    const selected = new Set(Array.isArray(input.selectedChangeIds) ? input.selectedChangeIds.map(String) : []);
    const draft = getDraftSet(db, draftId);
    if (!draft) throw new Error(`draft_not_found:${draftId}`);
    if (draft.status !== 'draft') throw new Error(`draft_not_pending:${draft.status}`);
    const changes = draft.changes.filter((c) => selected.size === 0 || selected.has(c.id));
    for (const change of changes) {
      const existing = getDocByPath(db, change.target_path);
      if (existing && change.base_content_hash && existing.content_hash !== change.base_content_hash) {
        const now = isoNow();
        db.prepare("UPDATE wiki_draft_sets SET status = 'conflict', updated_at = ? WHERE id = ?").run(now, draftId);
        db.prepare("UPDATE wiki_draft_changes SET status = 'conflict', updated_at = ? WHERE id = ?").run(now, change.id);
        appendEvent(db, 'draft_conflict', draftId, `Draft conflict for ${change.target_path}`, { target_path: change.target_path });
        throw new Error(`draft_conflict:${change.target_path}`);
      }
    }
    const tx = db.transaction(() => {
      const committed = [];
      for (const change of changes) {
        if (String(change.draft_body_markdown || '').length > Number(cfg.maxWikiPageChars || DEFAULT_WIKI_CONFIG.maxWikiPageChars)) {
          throw new Error(`wiki_page_too_large:${change.target_path}`);
        }
        const claims = parseJsonArray(change.draft_claims_json);
        const evidence = parseJsonArray(change.draft_evidence_json);
        const type = change.target_path === 'wiki/overview.md'
          ? 'overview'
          : change.target_path.startsWith('wiki/sources/')
            ? 'source_summary'
            : change.target_path.startsWith('wiki/entities/')
              ? 'entity'
              : change.target_path.startsWith('wiki/syntheses/')
                ? 'synthesis'
                : change.target_path.startsWith('wiki/comparisons/')
                  ? 'comparison'
                  : change.target_path.startsWith('wiki/queries/')
                    ? 'query'
                    : 'concept';
        const existing = getDocByPath(db, change.target_path);
        if (change.change_type === 'delete') {
          if (existing) deleteDocRow(db, existing.id, true);
          committed.push(change.target_path);
          continue;
        }
        if (existing) {
          updateDocRow(db, existing.id, {
            title: change.draft_title || existing.title,
            summary: change.draft_summary || existing.summary,
            body_markdown: change.draft_body_markdown,
            claims,
            evidence,
            status: 'active'
          }, { changeSummary: `approve draft ${draftId}` });
        } else {
          insertDocRow(db, {
            layer: 'wiki',
            type,
            path: change.target_path,
            title: change.draft_title || titleFromMarkdown(change.draft_body_markdown, change.target_path),
            summary: change.draft_summary,
            body_markdown: change.draft_body_markdown,
            claims,
            evidence
          });
        }
        db.prepare("UPDATE wiki_draft_changes SET status = 'approved', updated_at = ? WHERE id = ?").run(isoNow(), change.id);
        committed.push(change.target_path);
      }
      if (selected.size > 0) {
        const skipUnselected = db.prepare(
          "UPDATE wiki_draft_changes SET status = 'skipped', updated_at = ? WHERE draft_set_id = ? AND status = 'pending'"
        );
        skipUnselected.run(isoNow(), draftId);
      }
      db.prepare("UPDATE wiki_draft_sets SET status = 'approved', approved_at = ?, updated_at = ? WHERE id = ?").run(isoNow(), isoNow(), draftId);
      rebuildIndexDoc(db);
      appendLog(db, 'draft', draft.summary || draftId, committed.map((p) => `Approved [[${p}]]`));
      return { ok: true, draft_id: draftId, committed };
    });
    return tx();
  });
}

function rejectDraft(dataRoot, input = {}, config = {}) {
  return withDb(dataRoot, config, (db) => {
    const draftId = String(input.id || input.draftSetId || '').trim();
    const info = db.prepare("UPDATE wiki_draft_sets SET status = 'rejected', updated_at = ? WHERE id = ?").run(isoNow(), draftId);
    if (!info.changes) throw new Error(`draft_not_found:${draftId}`);
    appendEvent(db, 'draft_reject', draftId, `Rejected draft ${draftId}`, { reason: String(input.reason || '') });
    return { ok: true, draft_id: draftId };
  });
}

function searchWikiDocsBm25(dataRoot, input = {}, config = {}) {
  return withDb(dataRoot, config, (db) => searchWikiDocsInDb(db, input));
}

async function searchWikiDocs(dataRoot, input = {}, config = {}) {
  const cfg = normalizeConfig(config);
  const query = String(input.query || '').trim();
  const limit = Math.max(1, Math.min(100, Number(input.limit || input.bm25Limit || cfg.bm25Limit || 20)));
  const bm25Rows = searchWikiDocsBm25(dataRoot, { ...input, limit }, cfg);
  const merged = new Map();
  const addScore = (doc, score, source) => {
    if (!doc?.id || doc.status !== 'active') return;
    const key = doc.id;
    const existing = merged.get(key) || { ...doc, search_score: 0, search_sources: [] };
    existing.search_score += score;
    if (!existing.search_sources.includes(source)) existing.search_sources.push(source);
    merged.set(key, existing);
  };
  bm25Rows.forEach((doc, index) => {
    const layerBonus = doc.layer === 'wiki' ? 4 : doc.layer === 'system' ? 2 : 0;
    addScore(doc, (limit - index) * 2 + layerBonus, 'bm25');
  });

  if (query && cfg.semanticSearchEnabled !== false && input.semantic !== false) {
    try {
      const semanticRows = await searchWikiVectorDocs(dataRoot, query, {
        limit: Math.max(1, Math.min(100, Number(input.semanticLimit || cfg.semanticLimit || limit)))
      });
      const docs = withDb(dataRoot, cfg, (db) => semanticRows
        .map((row) => row.doc_id ? getDocById(db, row.doc_id) : getDocByPath(db, row.path))
        .filter((row) => row && row.status === 'active')
        .map(rowToDoc));
      docs.forEach((doc, index) => {
        const layerBonus = doc.layer === 'wiki' ? 4 : doc.layer === 'system' ? 2 : 0;
        addScore(doc, (semanticRows.length - index) * 1.5 + layerBonus, 'semantic');
      });
    } catch {
      // Semantic search is optional; BM25 remains authoritative fallback.
    }
  }

  return Array.from(merged.values())
    .sort((a, b) => b.search_score - a.search_score || String(a.path || '').localeCompare(String(b.path || '')))
    .slice(0, limit);
}

function searchWikiDocsInDb(db, input = {}) {
  const query = String(input.query || '').trim();
  const limit = Math.max(1, Math.min(100, Number(input.limit || input.bm25Limit || 20)));
  if (!query) return [];
  const fallbackSearch = () => {
    const terms = query
      .toLowerCase()
      .split(/[^a-z0-9가-힣_./-]+/)
      .map((term) => term.trim())
      .filter((term) => term.length >= 3)
      .slice(0, 12);
    const rows = db.prepare(
      `SELECT * FROM wiki_docs
       WHERE status = 'active'
       ORDER BY CASE WHEN layer = 'wiki' THEN 0 WHEN layer = 'system' THEN 1 ELSE 2 END, updated_at DESC`
    ).all();
    const ranked = rows
      .map((row) => {
        const haystack = [row.title, row.summary, row.body_text, row.tags_text, row.path].join(' ').toLowerCase();
        const score = terms.reduce((sum, term) => sum + (haystack.includes(term) ? 1 : 0), 0);
        return { row, score };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || String(b.row.updated_at || '').localeCompare(String(a.row.updated_at || '')))
      .slice(0, limit)
      .map((item) => item.row);
    return ranked.map(rowToDoc);
  };
  try {
    const rows = db.prepare(
      `SELECT d.*, bm25(wiki_docs_fts) AS score
       FROM wiki_docs_fts
       JOIN wiki_docs d ON d.id = wiki_docs_fts.doc_id
       WHERE wiki_docs_fts MATCH @query AND d.status = 'active'
       ORDER BY score ASC, CASE WHEN d.layer = 'wiki' THEN 0 WHEN d.layer = 'system' THEN 1 ELSE 2 END
       LIMIT @limit`
    ).all({ query, limit });
    const docs = rows.map(rowToDoc);
    return docs.length ? docs : fallbackSearch();
  } catch {
    return fallbackSearch();
  }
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
    claims: normalizeDraftClaims(response.claims, answer),
    evidence: normalizeDraftEvidence(response.evidence, null, answer)
  };
}

async function queryWiki(dataRoot, input = {}, config = {}) {
  const cfg = normalizeConfig(config);
  const question = String(input.question || input.query || '').trim();
  if (!question) throw new Error('question_required');
  const indexSnapshot = withDb(dataRoot, cfg, (db) => contextDoc(getDocByPath(db, 'index.md')));
  const hits = await searchWikiDocs(dataRoot, {
    query: question,
    limit: Number(input.limit || cfg.queryMaxPages || 8)
  }, cfg);
  return withDb(dataRoot, cfg, (db) => {
    const index = getDocByPath(db, 'index.md');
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
    const contextTrace = [
      'index.md',
      'search:bm25-semantic-merge',
      'context:wiki-first',
      rawFallbackUsed ? 'context:raw-fallback' : 'context:wiki-only',
      'answer:structured-provider'
    ];
    let draft = null;
    const saveMode = String(input.saveMode || input.save_mode || '').trim();
    if (saveMode === 'manual' || saveMode === 'draft') {
      const slug = slugify(question, 'query');
      const draftSet = createDraftSet(db, {
        draftType: 'query',
        summary: `Query answer: ${question.slice(0, 80)}`,
        createdBy: picked.provider,
        changes: [{
          path: `wiki/queries/${slug}.md`,
          title: question.slice(0, 120),
          summary: queryResponse.summary,
          bodyMarkdown: queryResponse.answer,
          claims: queryResponse.claims,
          evidence: queryResponse.evidence
        }],
        meta: {
          provider: picked.provider,
          context: {
            trace: contextTrace,
            indexRead: Boolean(indexSnapshot || index),
            contextPaths: contextRows.map((row) => row.path),
            rawFallbackUsed
          }
        }
      });
      draft = getDraftSet(db, draftSet.id);
    }
    appendEvent(db, 'query', draft?.id || '', `Query: ${question}`, {
      provider: picked.provider,
      contextTrace,
      citations: queryResponse.citations.map((c) => c.path)
    });
    return {
      answer: queryResponse.answer,
      citations: queryResponse.citations,
      indexRead: Boolean(indexSnapshot || index),
      contextTrace,
      provider: picked.provider,
      rawFallbackUsed,
      draft
    };
  });
}

async function relatedWikiDocs(dataRoot, input = {}, config = {}) {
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
  try {
    const rows = await searchWikiVectorDocs(dataRoot, queryText, {
      limit: Number(input.limit || cfg.semanticLimit || 20)
    });
    return withDb(dataRoot, cfg, (db) => rows
      .map((row) => row.doc_id ? getDocById(db, row.doc_id) : getDocByPath(db, row.path))
      .filter((row) => row && row.status === 'active' && (!idOrPath || row.id !== idOrPath && row.path !== idOrPath))
      .map(rowToDoc));
  } catch {
    return searchWikiDocsBm25(dataRoot, { query: queryText, limit: Number(input.limit || cfg.bm25Limit || 20) }, cfg)
      .filter((row) => !idOrPath || (row.id !== idOrPath && row.path !== idOrPath));
  }
}

function lintWiki(dataRoot, input = {}, config = {}) {
  return withDb(dataRoot, config, (db) => {
    const tx = db.transaction(() => {
      db.prepare("UPDATE wiki_lint_findings SET status = 'closed', updated_at = ? WHERE status = 'open'").run(isoNow());
      const findings = [];
      const addFinding = (finding) => {
        findings.push({
          id: randomId('finding'),
          finding_type: finding.type,
          severity: finding.severity || 'info',
          doc_id: finding.doc_id || '',
          claim_id: finding.claim_id || '',
          evidence_id: finding.evidence_id || '',
          target_path: finding.target_path || '',
          message: finding.message || '',
          meta_json: JSON.stringify(finding.meta || {}),
          status: 'open',
          created_at: isoNow(),
          updated_at: isoNow()
        });
      };

      const links = db.prepare('SELECT * FROM wiki_links').all();
      for (const link of links) {
        if (!getDocByPath(db, link.target_path)) {
          addFinding({
            type: 'broken_link',
            severity: 'warning',
            doc_id: link.from_doc_id,
            target_path: link.target_path,
            message: `Broken link target: ${link.target_path}`
          });
        }
      }

      const wikiDocs = db.prepare("SELECT * FROM wiki_docs WHERE layer = 'wiki' AND status = 'active'").all();
      for (const doc of wikiDocs) {
        if (doc.type !== 'overview' && doc.type !== 'source_summary') {
          const inbound = db.prepare('SELECT COUNT(*) AS n FROM wiki_links WHERE target_path = ?').get(doc.path).n;
          if (!inbound) {
            addFinding({
              type: 'orphan',
              severity: 'info',
              doc_id: doc.id,
              target_path: doc.path,
              message: `No inbound links for ${doc.path}`
            });
          }
        }
      }

      const claims = db.prepare('SELECT * FROM wiki_claims').all();
      for (const claim of claims) {
        const evidenceCount = db.prepare('SELECT COUNT(*) AS n FROM wiki_evidence WHERE doc_id = ? AND claim_id = ?').get(claim.doc_id, claim.claim_id).n;
        if (!evidenceCount && claim.status !== 'unsupported') {
          addFinding({
            type: 'unsupported_claim',
            severity: 'warning',
            doc_id: claim.doc_id,
            claim_id: claim.claim_id,
            message: `Claim has no evidence: ${claim.claim_text}`
          });
          addFinding({
            type: 'data_gap',
            severity: 'info',
            doc_id: claim.doc_id,
            claim_id: claim.claim_id,
            message: `Evidence is needed for claim: ${claim.claim_text}`,
            meta: { suggested_query: claim.claim_text }
          });
          addFinding({
            type: 'source_suggestion',
            severity: 'info',
            doc_id: claim.doc_id,
            claim_id: claim.claim_id,
            message: `Collect a raw source that supports or refutes: ${claim.claim_text}`,
            meta: { source_type: 'raw_source', search_query: claim.claim_text }
          });
        }
      }

      const evidenceRows = db.prepare('SELECT * FROM wiki_evidence').all();
      for (const ev of evidenceRows) {
        const source = getDocByPath(db, ev.source_path);
        if (!source) {
          addFinding({
            type: 'missing_source',
            severity: 'warning',
            doc_id: ev.doc_id,
            claim_id: ev.claim_id,
            evidence_id: ev.evidence_id,
            target_path: ev.source_path,
            message: `Evidence source not found: ${ev.source_path}`
          });
          continue;
        }
        if (Number(source.source_revision || 1) !== Number(ev.source_revision || 1) || source.content_hash !== ev.source_hash) {
          addFinding({
            type: 'stale_evidence',
            severity: 'warning',
            doc_id: ev.doc_id,
            claim_id: ev.claim_id,
            evidence_id: ev.evidence_id,
            target_path: ev.source_path,
            message: `Evidence is stale for ${ev.source_path}`
          });
        }
        if (ev.evidence_quote && !String(source.body_markdown || source.body_text || '').includes(ev.evidence_quote)) {
          addFinding({
            type: 'stale_evidence',
            severity: 'warning',
            doc_id: ev.doc_id,
            claim_id: ev.claim_id,
            evidence_id: ev.evidence_id,
            target_path: ev.source_path,
            message: `Evidence quote no longer matches ${ev.source_path}`
          });
        }
        if (Number(ev.quote_offset) >= 0 && Number(ev.quote_length) > 0 && ev.evidence_quote) {
          const actual = String(source.body_text || '').slice(Number(ev.quote_offset), Number(ev.quote_offset) + Number(ev.quote_length));
          if (actual && !actual.includes(ev.evidence_quote) && !ev.evidence_quote.includes(actual.trim())) {
            addFinding({
              type: 'stale_evidence',
              severity: 'warning',
              doc_id: ev.doc_id,
              claim_id: ev.claim_id,
              evidence_id: ev.evidence_id,
              target_path: ev.source_path,
              message: `Evidence quote offset no longer matches ${ev.source_path}`
            });
          }
        }
      }

      const conceptDocs = db.prepare("SELECT * FROM wiki_docs WHERE layer = 'wiki' AND type = 'concept' AND status = 'active'").all();
      const conceptsBySlug = new Map();
      for (const doc of conceptDocs) {
        const slug = slugify(doc.title || path.basename(doc.path, '.md'));
        const list = conceptsBySlug.get(slug) || [];
        list.push(doc);
        conceptsBySlug.set(slug, list);
      }
      for (const [slug, docs] of conceptsBySlug.entries()) {
        if (docs.length > 1) {
          addFinding({
            type: 'duplicate_concept',
            severity: 'info',
            doc_id: docs[0].id,
            target_path: docs[0].path,
            message: `Duplicate concept candidate: ${slug}`,
            meta: { paths: docs.map((doc) => doc.path) }
          });
        }
      }

      const knownConceptSlugs = new Set(conceptDocs.map((doc) => slugify(doc.title || path.basename(doc.path, '.md'))));
      const stop = new Set(['source', 'wiki', 'claim', 'evidence', 'should', 'about', 'there', 'their', 'with', 'from', 'that', 'this', '문서', '원본']);
      const termDocs = new Map();
      const activeDocs = db.prepare("SELECT id, path, body_text FROM wiki_docs WHERE status = 'active' AND layer IN ('raw', 'wiki')").all();
      for (const doc of activeDocs) {
        const seen = new Set(String(doc.body_text || '').toLowerCase().match(/[a-z0-9가-힣][a-z0-9가-힣_.-]{3,40}/g) || []);
        for (const term of seen) {
          if (stop.has(term) || knownConceptSlugs.has(slugify(term))) continue;
          const list = termDocs.get(term) || [];
          list.push(doc.path);
          termDocs.set(term, list);
        }
      }
      Array.from(termDocs.entries())
        .filter(([, paths]) => paths.length >= 3)
        .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
        .slice(0, 5)
        .forEach(([term, paths]) => {
          addFinding({
            type: 'missing_concept',
            severity: 'info',
            target_path: `wiki/concepts/${slugify(term)}.md`,
            message: `Repeated term may need a concept page: ${term}`,
            meta: { term, paths: paths.slice(0, 8) }
          });
        });

      const vectorDocs = db.prepare("SELECT * FROM wiki_docs WHERE status = 'active'").all();
      for (const doc of vectorDocs) {
        const expectedHash = wikiVectorHash(doc);
        if (doc.vector_status === 'failed') {
          addFinding({
            type: 'vector_failure',
            severity: 'warning',
            doc_id: doc.id,
            target_path: doc.path,
            message: `Vector sync failed for ${doc.path}`
          });
          continue;
        }
        if (doc.vector_status === 'synced' && doc.vector_hash && doc.vector_hash !== expectedHash) {
          addFinding({
            type: 'vector_drift',
            severity: 'warning',
            doc_id: doc.id,
            target_path: doc.path,
            message: `Vector hash drift for ${doc.path}`
          });
        }
      }

      const insertFinding = db.prepare(
        `INSERT INTO wiki_lint_findings(
          id, finding_type, severity, doc_id, claim_id, evidence_id, target_path, message,
          meta_json, status, created_at, updated_at
        ) VALUES (
          @id, @finding_type, @severity, @doc_id, @claim_id, @evidence_id, @target_path, @message,
          @meta_json, @status, @created_at, @updated_at
        )`
      );
      for (const finding of findings) insertFinding.run(finding);

      const report = [
        '# Wiki Lint Report',
        '',
        `Generated: ${isoNow()}`,
        '',
        findings.length ? findings.map((f) => `- ${f.severity} ${f.finding_type}: ${f.message}`).join('\n') : '- No findings.'
      ].join('\n');
      const existing = getDocByPath(db, 'wiki/lint-report.md');
      if (existing) {
        updateDocRow(db, existing.id, { body_markdown: report, summary: `${findings.length} finding(s)` }, { changeSummary: 'lint report' });
      } else {
        insertDocRow(db, {
          layer: 'system',
          type: 'lint_report',
          path: 'wiki/lint-report.md',
          title: 'Wiki Lint Report',
          summary: `${findings.length} finding(s)`,
          body_markdown: report
        });
      }
      appendLog(db, 'lint', 'Wiki health check', [`Findings: ${findings.length}`]);
      return { ok: true, findings };
    });
    return tx();
  });
}

function exportMarkdown(dataRoot, input = {}, config = {}) {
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

async function retryVectorSyncQueue(dataRoot, input = {}, config = {}) {
  const cfg = normalizeConfig(config);
  const limit = Math.max(1, Math.min(1000, Number(input.limit || 1000)));
  const db = openWikiDb(dataRoot, cfg);
  try {
    initSchema(db);
    const rows = db.prepare('SELECT * FROM vector_sync_queue ORDER BY created_at LIMIT ?').all(limit);
    const processed = [];
    const failed = [];
    for (const row of rows) {
      try {
        if (row.op === 'delete') {
          await deleteWikiVectorDoc(dataRoot, row.doc_id);
          db.prepare('DELETE FROM vector_sync_queue WHERE id = ?').run(row.id);
          processed.push(row.id);
          continue;
        }
        const doc = getDocById(db, row.doc_id);
        if (!doc || doc.status !== 'active') {
          db.prepare('DELETE FROM vector_sync_queue WHERE id = ?').run(row.id);
          processed.push(row.id);
          continue;
        }
        const vectorHash = wikiVectorHash(doc);
        if (doc.vector_hash && doc.vector_hash === vectorHash && doc.vector_status === 'synced') {
          db.prepare('DELETE FROM vector_sync_queue WHERE id = ?').run(row.id);
          processed.push(row.id);
          continue;
        }
        const out = await upsertWikiVectorDoc(dataRoot, doc);
        db.prepare(
          "UPDATE wiki_docs SET vector_status = 'synced', vector_updated_at = ?, vector_hash = ? WHERE id = ?"
        ).run(isoNow(), out.vector_hash || vectorHash, doc.id);
        db.prepare('DELETE FROM vector_sync_queue WHERE id = ?').run(row.id);
        processed.push(row.id);
      } catch (err) {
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
    }
    return {
      ok: failed.length === 0,
      processed: processed.length,
      failed: failed.length,
      support: getWikiVectorSupportStatus(),
      errors: failed
    };
  } finally {
    db.close();
  }
}

async function rebuildVectorIndex(dataRoot, input = {}, config = {}) {
  const queued = withDb(dataRoot, config, (db) => {
    const docs = db.prepare("SELECT id FROM wiki_docs WHERE status = 'active'").all();
    db.prepare('DELETE FROM vector_sync_queue').run();
    for (const doc of docs) queueVectorSync(db, doc.id, 'upsert');
    db.prepare("UPDATE wiki_docs SET vector_status = 'pending' WHERE status = 'active'").run();
    return docs.length;
  });
  return retryVectorSyncQueue(dataRoot, { limit: queued }, config);
}

function wikiStats(dataRoot, config = {}) {
  return withDb(dataRoot, config, (db) => {
    const byLayer = db.prepare('SELECT layer, COUNT(*) AS count FROM wiki_docs GROUP BY layer').all();
    const byType = db.prepare('SELECT type, COUNT(*) AS count FROM wiki_docs GROUP BY type').all();
    const drafts = db.prepare("SELECT status, COUNT(*) AS count FROM wiki_draft_sets GROUP BY status").all();
    const findings = db.prepare("SELECT finding_type, COUNT(*) AS count FROM wiki_lint_findings WHERE status = 'open' GROUP BY finding_type").all();
    const vectorPending = db.prepare('SELECT COUNT(*) AS n FROM vector_sync_queue').get().n;
    const vectorFailed = db.prepare("SELECT COUNT(*) AS n FROM wiki_docs WHERE vector_status = 'failed'").get().n;
    return { byLayer, byType, drafts, findings, vectorPending, vectorFailed, vectorSupport: getWikiVectorSupportStatus() };
  });
}

module.exports = {
  DEFAULT_WIKI_CONFIG,
  wikiDbPath,
  initWiki,
  createWikiDoc,
  updateWikiDoc,
  deleteWikiDoc,
  listWikiDocs,
  getWikiDoc,
  addRawSource,
  replaceRawSource,
  suggestSplit,
  materializeDraftForRaw,
  listDraftSets,
  getWikiDraft,
  approveDraft,
  rejectDraft,
  searchWikiDocs,
  queryWiki,
  relatedWikiDocs,
  lintWiki,
  exportMarkdown,
  retryVectorSyncQueue,
  rebuildVectorIndex,
  wikiStats,
  normalizeBodyText,
  extractLinks,
  extractClaims,
  extractEvidence,
  slugify,
  sha256
};
