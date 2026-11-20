const { hash, fail, now } = require('./contracts');

const MIGRATION = `
CREATE TABLE IF NOT EXISTS knowledge_schema_migrations(version INTEGER PRIMARY KEY, checksum TEXT NOT NULL, applied_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS wiki_blob_objects(
  id TEXT PRIMARY KEY CHECK(length(id)=64), byte_size INTEGER NOT NULL CHECK(byte_size>=0),
  detected_mime TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('ready','deleting')),
  created_at TEXT NOT NULL, unreferenced_at TEXT, metadata_json TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS wiki_blob_variants(
  original_blob_id TEXT NOT NULL REFERENCES wiki_blob_objects(id) ON DELETE CASCADE,
  profile TEXT NOT NULL, blob_id TEXT NOT NULL REFERENCES wiki_blob_objects(id),
  PRIMARY KEY(original_blob_id,profile)
);
CREATE TABLE IF NOT EXISTS wiki_source_snapshots(
  id TEXT PRIMARY KEY, source_doc_id TEXT REFERENCES wiki_docs(id) ON DELETE SET NULL,
  source_path TEXT NOT NULL, source_revision INTEGER NOT NULL, source_content_hash TEXT NOT NULL,
  digest TEXT NOT NULL, canonical_blob_id TEXT NOT NULL REFERENCES wiki_blob_objects(id),
  ir_blob_id TEXT NOT NULL REFERENCES wiki_blob_objects(id), extraction_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS wiki_import_sessions(
  id TEXT PRIMARY KEY, request_id TEXT NOT NULL UNIQUE, input_digest TEXT NOT NULL,
  source_doc_id TEXT REFERENCES wiki_docs(id) ON DELETE SET NULL,
  snapshot_id TEXT REFERENCES wiki_source_snapshots(id),
  change_set_id TEXT REFERENCES wiki_change_sets(id) ON DELETE SET NULL,
  state TEXT NOT NULL, phase TEXT NOT NULL DEFAULT '', revision INTEGER NOT NULL DEFAULT 1,
  cancel_requested INTEGER NOT NULL DEFAULT 0, input_json TEXT NOT NULL,
  draft_json TEXT NOT NULL DEFAULT '{}', error_code TEXT NOT NULL DEFAULT '',
  receipt_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS wiki_import_steps(
  session_id TEXT NOT NULL REFERENCES wiki_import_sessions(id) ON DELETE CASCADE,
  step_key TEXT NOT NULL, input_hash TEXT NOT NULL, result_json TEXT NOT NULL,
  created_at TEXT NOT NULL, PRIMARY KEY(session_id,step_key,input_hash)
);
CREATE TABLE IF NOT EXISTS wiki_blob_refs(
  id TEXT PRIMARY KEY, blob_id TEXT NOT NULL REFERENCES wiki_blob_objects(id),
  doc_id TEXT REFERENCES wiki_docs(id) ON DELETE CASCADE,
  change_item_id TEXT REFERENCES wiki_change_set_items(id) ON DELETE CASCADE,
  snapshot_id TEXT REFERENCES wiki_source_snapshots(id) ON DELETE CASCADE,
  session_id TEXT REFERENCES wiki_import_sessions(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL, occurrence_id TEXT NOT NULL, metadata_json TEXT NOT NULL DEFAULT '{}',
  CHECK ((doc_id IS NOT NULL)+(change_item_id IS NOT NULL)+(snapshot_id IS NOT NULL)+(session_id IS NOT NULL)=1)
);
CREATE INDEX IF NOT EXISTS wiki_blob_refs_blob ON wiki_blob_refs(blob_id);
CREATE INDEX IF NOT EXISTS wiki_blob_refs_doc ON wiki_blob_refs(doc_id);
CREATE INDEX IF NOT EXISTS wiki_blob_refs_snapshot ON wiki_blob_refs(snapshot_id);
CREATE INDEX IF NOT EXISTS wiki_blob_refs_session ON wiki_blob_refs(session_id);
CREATE UNIQUE INDEX IF NOT EXISTS wiki_blob_refs_doc_unique ON wiki_blob_refs(doc_id,purpose,occurrence_id) WHERE doc_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS wiki_blob_refs_snapshot_unique ON wiki_blob_refs(snapshot_id,purpose,occurrence_id) WHERE snapshot_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS wiki_blob_refs_session_unique ON wiki_blob_refs(session_id,purpose,occurrence_id) WHERE session_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS wiki_source_spans(
  id TEXT PRIMARY KEY, doc_id TEXT REFERENCES wiki_docs(id) ON DELETE CASCADE,
  change_item_id TEXT REFERENCES wiki_change_set_items(id) ON DELETE CASCADE,
  snapshot_id TEXT NOT NULL REFERENCES wiki_source_snapshots(id),
  start_block INTEGER NOT NULL, end_block INTEGER NOT NULL, content_mode TEXT NOT NULL,
  body_hash TEXT NOT NULL,
  CHECK ((doc_id IS NOT NULL)+(change_item_id IS NOT NULL)=1)
);
CREATE INDEX IF NOT EXISTS wiki_source_spans_snapshot ON wiki_source_spans(snapshot_id);
CREATE TABLE IF NOT EXISTS wiki_change_set_apply_requests(
  request_id TEXT PRIMARY KEY, change_set_id TEXT NOT NULL UNIQUE REFERENCES wiki_change_sets(id),
  input_digest TEXT NOT NULL, receipt_json TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS wiki_import_lease(
  name TEXT PRIMARY KEY, owner TEXT NOT NULL, epoch INTEGER NOT NULL, until_ms INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS wiki_blob_export_pins(
  export_id TEXT NOT NULL, blob_id TEXT NOT NULL REFERENCES wiki_blob_objects(id),
  expires_ms INTEGER NOT NULL, PRIMARY KEY(export_id,blob_id)
);
`;

const ELEMENT_SPANS_MIGRATION = "ALTER TABLE wiki_source_spans ADD COLUMN details_json TEXT NOT NULL DEFAULT '{}'";
const MIGRATION_CHECKSUMS = { 1: hash(MIGRATION), 2: hash(ELEMENT_SPANS_MIGRATION) };

function appliedKnowledgeMigrations(db) {
  const versions = new Set<number>();
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='knowledge_schema_migrations'").get()) return versions;
  for (const { version, checksum } of db.prepare('SELECT version,checksum FROM knowledge_schema_migrations WHERE version IN (1,2)').all()) {
    if (checksum !== MIGRATION_CHECKSUMS[version]) fail('knowledge_migration_checksum');
    versions.add(version);
  }
  return versions;
}

function ensureKnowledgeSchema(db) {
  if (appliedKnowledgeMigrations(db).size === 2) return;
  db.transaction(() => {
    // Recheck under the write lock and publish the new schema in one commit.
    const applied = appliedKnowledgeMigrations(db);
    if (!applied.has(1)) {
      db.exec(MIGRATION);
      const columns = db.prepare('PRAGMA table_info(wiki_change_sets)').all().map((row) => row.name);
      if (!columns.includes('format_version')) db.exec('ALTER TABLE wiki_change_sets ADD COLUMN format_version INTEGER NOT NULL DEFAULT 1');
      if (!columns.includes('draft_revision')) db.exec('ALTER TABLE wiki_change_sets ADD COLUMN draft_revision INTEGER NOT NULL DEFAULT 1');
      db.prepare('INSERT INTO knowledge_schema_migrations VALUES(1,?,?)').run(MIGRATION_CHECKSUMS[1], now());
    }
    if (!applied.has(2)) {
      db.exec(ELEMENT_SPANS_MIGRATION);
      db.prepare('INSERT INTO knowledge_schema_migrations VALUES(2,?,?)').run(MIGRATION_CHECKSUMS[2], now());
    }
  }).immediate();
}
module.exports = { ensureKnowledgeSchema };
