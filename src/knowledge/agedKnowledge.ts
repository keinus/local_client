const { knowledgeStoreInternals: store, deleteWikiDocs } = require('../wikiStore');

const DEFAULT_AGE_DAYS = 90;
const DAY_MS = 86400000;

function integer(value, fallback, min, max) {
  const number = value === undefined ? fallback : value;
  if (!Number.isSafeInteger(number) || number < min || number > max) throw new Error('knowledge_aged_invalid_input');
  return number;
}

function listAgedKnowledge(dataRoot, input: any = {}, config = {}) {
  const days = integer(input.days, DEFAULT_AGE_DAYS, 1, 36500);
  const limit = integer(input.limit, 100, 1, 500);
  const requestedOffset = integer(input.offset, 0, 0, 100000000);
  if (input.query !== undefined && (typeof input.query !== 'string' || input.query.length > 300)) throw new Error('knowledge_aged_invalid_input');
  const query = String(input.query || '').trim().toLowerCase();
  const db = store.openWikiDb(dataRoot, config);
  const now = new Date().toISOString();
  const baseline = "COALESCE(NULLIF(r.last_reviewed_at, ''), NULLIF(d.updated_at, ''), d.created_at)";
  const from = `FROM wiki_docs d LEFT JOIN wiki_doc_reviews r ON r.doc_id = d.id
    WHERE d.layer = 'wiki' AND d.status = 'active'
    AND julianday(${baseline}) <= julianday(@now) - @days`;
  const filter = " AND (@query = '' OR instr(lower(d.title), @query) > 0 OR instr(lower(d.path), @query) > 0)";
  return db.transaction(() => {
    const total = db.prepare(`SELECT COUNT(*) AS n ${from}${filter}`).get({ now, days, query }).n;
    const totalAged = query ? db.prepare(`SELECT COUNT(*) AS n ${from}`).get({ now, days }).n : total;
    const offset = Math.min(requestedOffset, Math.max(0, Math.ceil(total / limit) - 1) * limit);
    const rows = db.prepare(`SELECT d.id, d.layer, d.path, d.title, d.revision, d.updated_at,
      r.last_reviewed_at, ${baseline} AS review_baseline_at
      ${from}${filter} ORDER BY julianday(${baseline}), d.path LIMIT @limit OFFSET @offset`)
      .all({ now, days, query, limit, offset })
      .map((row) => ({ ...row, age_days: Math.floor((Date.parse(now) - Date.parse(row.review_baseline_at)) / DAY_MS) }));
    return { rows, total, totalAged, days, limit, offset, checkedAt: now };
  })();
}

function selectedDocs(db, input) {
  if (!Array.isArray(input?.items) || !input.items.length || input.items.length > 500) throw new Error('knowledge_aged_selection_required');
  const ids = new Set();
  return input.items.map((item) => {
    if (!item || typeof item.id !== 'string' || !item.id || item.id.length > 1024 || ids.has(item.id)) throw new Error('knowledge_aged_invalid_selection');
    ids.add(item.id);
    integer(item.revision, 0, 1, Number.MAX_SAFE_INTEGER);
    const doc = db.prepare("SELECT * FROM wiki_docs WHERE id = ? AND layer = 'wiki' AND status = 'active'").get(item.id);
    if (!doc || doc.revision !== item.revision) throw new Error('knowledge_aged_document_changed');
    return doc;
  });
}

function reviewAgedKnowledge(dataRoot, input, config = {}) {
  const db = store.openWikiDb(dataRoot, config);
  return db.transaction(() => {
    const docs = selectedDocs(db, input);
    const reviewedAt = new Date().toISOString();
    const write = db.prepare(`INSERT INTO wiki_doc_reviews(doc_id, last_reviewed_at) VALUES (?, ?)
      ON CONFLICT(doc_id) DO UPDATE SET last_reviewed_at = excluded.last_reviewed_at`);
    for (const doc of docs) write.run(doc.id, reviewedAt);
    store.appendEvent(db, 'knowledge_validity_review', '', `Confirmed ${docs.length} Wiki documents as valid`, {
      docIds: docs.map((doc) => doc.id), reviewedAt
    });
    return { ok: true, reviewedCount: docs.length, reviewedAt };
  }).immediate();
}

function deleteAgedKnowledge(dataRoot, input, config = {}) {
  const db = store.openWikiDb(dataRoot, config);
  return db.transaction(() => {
    const docs = selectedDocs(db, input);
    return deleteWikiDocs(dataRoot, { paths: docs.map((doc) => doc.id) }, config);
  }).immediate();
}

module.exports = { DEFAULT_AGE_DAYS, listAgedKnowledge, reviewAgedKnowledge, deleteAgedKnowledge };
