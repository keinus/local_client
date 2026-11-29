const { WIKI_SEARCH_PRIMARY_MASK, WIKI_SEARCH_ALL_MASK, WIKI_SEARCH_CHANNEL_MASK } = require('../wikiSearchTypes');
const { prepareWikiWriteStatement } = require('./documentDb');
const { isoNow, randomId } = require('./rowValues');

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

function pendingSearchIndexSyncCount(db) {
  try {
    return Number(db.prepare('SELECT COUNT(*) AS n FROM search_index_sync_queue').get().n || 0);
  } catch {
    return 0;
  }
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
  // Rebuilds enqueue vector projection at a single timestamp. Keep Q8 batch
  // composition stable across rebuilds of the same document set.
  const rows = db.prepare(
    `SELECT q.id AS queue_id, q.doc_id AS queue_doc_id, q.op AS queue_op,
            q.target_revision, q.target_content_hash, q.target_path, q.target_layer,
            q.required_mask, q.attempts, q.last_error, q.created_at AS queue_created_at,
            q.updated_at AS queue_updated_at, d.*
     FROM search_index_sync_queue q
     LEFT JOIN wiki_docs d ON d.id = q.doc_id
     ORDER BY CASE WHEN (q.required_mask & ${WIKI_SEARCH_PRIMARY_MASK}) != 0 THEN 0 ELSE 1 END,
              CASE WHEN q.doc_id = ? THEN 0 ELSE 1 END,
              q.created_at, q.target_path, q.id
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
  const requiredMask = Math.max(0, Number(currentQueue.required_mask || 0));
  const appliedMask = Math.max(0, Number(completedMask || 0)) & requiredMask;
  const remainingMask = requiredMask & ~appliedMask;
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
  const mask = Number(failedMask || 0);
  const vectorOnly = (mask & WIKI_SEARCH_CHANNEL_MASK.vector) !== 0 && (mask & WIKI_SEARCH_PRIMARY_MASK) === 0;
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

module.exports = {
  queueSearchIndex,
  queueSearchGraphDependents,
  pendingSearchIndexSyncCount,
  searchProjectionSnapshots,
  readSearchIndexQueueBatch,
  markSearchProjectionSuccess,
  markSearchProjectionFailure
};
