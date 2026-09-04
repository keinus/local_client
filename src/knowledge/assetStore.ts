const fs = require('node:fs');
const path = require('node:path');
const { ASSET_ID, LIMITS, fail, hash, id, now, json, managedImages } = require('./contracts');

function objectPath(root, blobId) {
  if (!ASSET_ID.test(blobId)) fail('knowledge_invalid_asset_id');
  return path.join(root, 'wiki_assets', 'objects', blobId.slice(0, 2), blobId);
}
function putBlob(root, db, bytes, mime = 'application/octet-stream', metadata = {}) {
  const buffer = Buffer.from(bytes);
  const blobId = hash(buffer);
  const file = objectPath(root, blobId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Write and sync before the short publication lock. GC uses this same SQLite
  // writer barrier for object renames, preventing a ready-but-missing object.
  const temp = file + '.' + id('tmp');
  const fd = fs.openSync(temp, 'wx');
  try { fs.writeFileSync(fd, buffer); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  try {
    db.transaction(() => {
      if (!fs.existsSync(file)) fs.renameSync(temp, file);
      else if (fs.statSync(file).size !== buffer.length || hash(fs.readFileSync(file)) !== blobId) fail('knowledge_asset_corrupt');
      db.prepare(`INSERT INTO wiki_blob_objects(id,byte_size,detected_mime,state,created_at,metadata_json)
        VALUES(?,?,?,'ready',?,?) ON CONFLICT(id) DO UPDATE SET state='ready',unreferenced_at=NULL,
        detected_mime=CASE WHEN excluded.detected_mime!='application/octet-stream' THEN excluded.detected_mime ELSE detected_mime END,
        metadata_json=CASE WHEN excluded.metadata_json!='{}' THEN excluded.metadata_json ELSE metadata_json END`)
        .run(blobId, buffer.length, mime, now(), JSON.stringify(metadata));
    }).immediate();
  } finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
  return blobId;
}
function readyBlob(db, blobId) {
  const row = db.prepare("SELECT * FROM wiki_blob_objects WHERE id=? AND state='ready'").get(blobId);
  if (!row) fail('knowledge_asset_unavailable');
  return row;
}
function readBlob(root, db, blobId, maxBytes = LIMITS.documentBytes) {
  const row = readyBlob(db, blobId);
  if (row.byte_size > maxBytes) fail('knowledge_asset_read_limit');
  const bytes = fs.readFileSync(objectPath(root, blobId));
  if (bytes.length !== row.byte_size || hash(bytes) !== blobId) fail('knowledge_asset_corrupt');
  return bytes;
}
function addRef(db, owner, blobId, purpose, occurrenceId, metadata = {}) {
  const allowed = ['doc_id', 'change_item_id', 'snapshot_id', 'session_id'];
  const keys = Object.keys(owner);
  if (keys.length !== 1 || !allowed.includes(keys[0])) fail('knowledge_invalid_asset_owner');
  readyBlob(db, blobId);
  db.prepare('INSERT INTO wiki_blob_refs(id,blob_id,' + keys[0] + ',purpose,occurrence_id,metadata_json) VALUES(?,?,?,?,?,?)')
    .run(id('ref'), blobId, owner[keys[0]], purpose, occurrenceId, JSON.stringify(metadata));
}
function reconcileDocumentAssets(db, doc) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='wiki_blob_refs'").get()) {
    if (managedImages(doc.body_markdown).length) fail('knowledge_asset_unavailable');
    return;
  }
  const previousRefs = db.prepare("SELECT * FROM wiki_blob_refs WHERE doc_id=? AND purpose='image'").all(doc.id);
  db.prepare('DELETE FROM wiki_blob_refs WHERE doc_id=?').run(doc.id);
  for (const image of managedImages(doc.body_markdown)) {
    const previous = previousRefs.find((ref) => ref.occurrence_id === image.occurrenceId && ref.blob_id === image.blobId);
    addRef(db, { doc_id: doc.id }, image.blobId, 'image', image.occurrenceId, {...json(previous?.metadata_json,{}),alt:image.alt});
  }
  // Every mutation path shares this wiki store hook.
  db.prepare("UPDATE wiki_source_spans SET content_mode='edited' WHERE doc_id=? AND body_hash!=?")
    .run(doc.id, hash(doc.body_markdown));
}
function authorizeAsset(db, owner, blobId) {
  if (!owner || typeof owner !== 'object') fail('knowledge_asset_owner_required');
  const column = owner.docId ? 'doc_id' : owner.sessionId ? 'session_id' : '';
  const value = owner.docId || owner.sessionId;
  if (!column || typeof value !== 'string') fail('knowledge_asset_owner_required');
  if (!db.prepare(`SELECT 1 FROM wiki_blob_refs WHERE ${column}=? AND blob_id=?
      UNION ALL SELECT 1 FROM wiki_blob_refs r JOIN wiki_import_sessions s ON s.snapshot_id=r.snapshot_id
      WHERE ?='session_id' AND s.id=? AND r.blob_id=?
      UNION ALL SELECT 1 FROM wiki_blob_refs r JOIN wiki_source_snapshots s ON s.id=r.snapshot_id
      WHERE ?='doc_id' AND r.blob_id=? AND (s.source_doc_id=? OR EXISTS(
        SELECT 1 FROM wiki_source_spans p WHERE p.snapshot_id=s.id AND p.doc_id=?)) LIMIT 1`)
      .get(value, blobId, column, value, blobId, column, blobId, value, value)) {
    fail('knowledge_asset_access_denied');
  }
  return readyBlob(db, blobId);
}
function previewAsset(root, db, owner, blobId) {
  authorizeAsset(db, owner, blobId);
  const variant = db.prepare("SELECT blob_id FROM wiki_blob_variants WHERE original_blob_id=? AND profile='display-v1'").get(blobId);
  if (!variant) return { unsupported: true };
  return { mime: 'image/webp', bytes: Uint8Array.from(readBlob(root, db, variant.blob_id, LIMITS.previewBytes)) };
}
function listAssets(db, docId = '', offset = 0) {
  return db.prepare(`SELECT b.*, (SELECT COUNT(*) FROM wiki_blob_refs r WHERE r.blob_id=b.id) AS reference_count
    FROM wiki_blob_objects b WHERE b.detected_mime LIKE 'image/%'
    AND EXISTS(SELECT 1 FROM wiki_blob_refs r WHERE r.blob_id=b.id ${docId ? 'AND r.doc_id=@docId' : ''})
    ORDER BY b.created_at DESC,b.id LIMIT 100 OFFSET @offset`).all({ ...(docId ? {docId} : {}), offset: Math.max(0, offset) })
    .map((row) => ({
      id: row.id, bytes: row.byte_size, mime: row.detected_mime, metadata: json(row.metadata_json, {}),
      owner: (() => {
        const doc = db.prepare(`SELECT doc_id FROM wiki_blob_refs WHERE blob_id=? AND doc_id IS NOT NULL
          UNION ALL SELECT s.source_doc_id FROM wiki_blob_refs r JOIN wiki_source_snapshots s ON s.id=r.snapshot_id WHERE r.blob_id=? AND s.source_doc_id IS NOT NULL
          UNION ALL SELECT p.doc_id FROM wiki_blob_refs r JOIN wiki_source_spans p ON p.snapshot_id=r.snapshot_id WHERE r.blob_id=? AND p.doc_id IS NOT NULL LIMIT 1`).get(row.id, row.id, row.id);
        if (doc) return {docId: doc.doc_id};
        const session = db.prepare(`SELECT session_id FROM wiki_blob_refs WHERE blob_id=? AND session_id IS NOT NULL
          UNION ALL SELECT s.id FROM wiki_blob_refs r JOIN wiki_import_sessions s ON s.snapshot_id=r.snapshot_id WHERE r.blob_id=? LIMIT 1`).get(row.id, row.id);
        return session ? {sessionId: session.session_id} : null;
      })(),
      references: db.prepare(`SELECT r.doc_id,r.session_id,r.snapshot_id,r.purpose,r.occurrence_id,
        d.path,d.title,r.metadata_json FROM wiki_blob_refs r LEFT JOIN wiki_docs d ON d.id=r.doc_id WHERE r.blob_id=? LIMIT 100`).all(row.id)
        .map((ref) => ({...ref, alt: json(ref.metadata_json, {}).alt || ''})),
      referenceCount: row.reference_count
    }));
}
module.exports = { objectPath, putBlob, readyBlob, readBlob, addRef, reconcileDocumentAssets, authorizeAsset, previewAsset, listAssets };
