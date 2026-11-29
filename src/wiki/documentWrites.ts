const {
  escapeSqlLike,
  prepareWikiWriteStatement,
  getDocByPath,
  getDocById,
  appendEvent
} = require('./documentDb');
const {
  SYSTEM_PAGE_PATHS,
  SYSTEM_GENERATED_PAGE_PATHS,
  normalizeBodyText,
  titleFromMarkdown,
  normalizePath,
  managementModeForLayer,
  splitTags,
  extractLinks,
  extractAssets,
  guessAssetMimeType,
  assetRoleForMime,
  extractClaims,
  extractEvidence,
  buildDocInput
} = require('./documentFields');
const { isoNow, randomId, sha256 } = require('./rowValues');
const { queueSearchIndex, queueSearchGraphDependents } = require('./searchQueue');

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
  require('../knowledge/assetStore').reconcileDocumentAssets(db, doc);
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
  if (!options.skipWikiSizeValidation) require('../knowledge/wikiStoredSize').validateStoredWikiEdit(db,existing,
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
  const { hasStoredWikiSizes, storedWikiSize, measureStoredWikiEdit } = require('../knowledge/wikiStoredSize');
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
    const {storedWikiItem,validateStoredWikiEdit}=require('../knowledge/wikiStoredSize');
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

module.exports = {
  insertDocRow,
  updateDocRow,
  createDocDeleteStatements,
  deleteDocRow,
  rewritePathPrefix,
  wikiMoveDestination,
  planWikiBacklinkSizes,
  moveDocRow
};
