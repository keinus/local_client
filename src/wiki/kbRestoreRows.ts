const { getDocByPath } = require('./documentDb');
const { normalizeFolderPath, folderNameFromPath, folderLayerFromPath } = require('./documentFields');
const { isoNow, randomId } = require('./rowValues');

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

module.exports = { importKbFolderRows, normalizeKbEvidence, restoreSourceLinksForDoc };
