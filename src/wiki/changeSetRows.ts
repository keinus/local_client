const { getDocByPath, getDocById, appendEvent } = require('./documentDb');
const {
  normalizeBodyText,
  titleFromMarkdown,
  assertSafeWikiPath,
  managementModeForLayer,
  uniqueTags
} = require('./documentFields');
const { docRevisionSnapshot } = require('./documentReads');
const {
  isoNow,
  randomId,
  sha256,
  asObject,
  parseStoredJson
} = require('./rowValues');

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

module.exports = {
  changeSetSnapshot,
  editableSnapshotHash,
  hydrateWikiChangeSet,
  createWikiChangeSetInDb,
  wikiChangeSetConflict,
  validateChangeSetSourcePrecondition,
  validateChangeSetTargetPreconditions,
  validEvidenceLocator,
  validateChangeSetEvidence,
  persistWikiChangeSetConflict
};
