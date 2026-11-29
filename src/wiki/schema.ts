const { WIKI_SEARCH_SCHEMA_VERSION } = require('../wikiSearchStore');
const { isoNow } = require('./rowValues');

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

module.exports = { initWikiSchema };
