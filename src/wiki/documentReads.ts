const { getDocById, withDb } = require('./documentDb');
const { normalizeTreeParentPath, tagsFromRow } = require('./documentFields');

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
  'management_mode',
  'freshness_status',
  'immutable',
  'content_hash',
  'source_revision',
  'revision',
  'created_at',
  'updated_at'
];

const WIKI_LIST_DOCS_METADATA_COLUMNS = WIKI_LIST_DOCS_METADATA_COLUMN_NAMES.join(', ');

const WIKI_LIST_DOCS_METADATA_SELECT = WIKI_LIST_DOCS_METADATA_COLUMN_NAMES.map((column) => `d.${column}`).join(', ');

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

function docRevisionSnapshot(db, doc) {
  const row = getDocById(db, doc?.id || doc);
  if (!row) return {};
  return {
    id: row.id,
    layer: row.layer,
    type: row.type,
    path: row.path,
    category: row.category,
    sortOrder: Number(row.sort_order || 0),
    title: row.title,
    sourceUri: row.source_uri,
    bodyMarkdown: row.body_markdown,
    summary: row.summary,
    tags: tagsFromRow(row),
    status: row.status,
    managementMode: row.management_mode,
    freshnessStatus: row.freshness_status,
    sourceRevision: Number(row.source_revision || 1),
    contentHash: row.content_hash,
    claims: db.prepare('SELECT claim_id, claim_text, claim_type, confidence, status FROM wiki_claims WHERE doc_id = ? ORDER BY claim_id').all(row.id),
    evidence: db.prepare(
      `SELECT claim_id, evidence_id, source_doc_id, source_path, source_revision, source_hash,
              usage_type, citation_label, locator, quote_offset, quote_length, evidence_quote, confidence
       FROM wiki_evidence WHERE doc_id = ? ORDER BY claim_id, evidence_id`
    ).all(row.id),
    sourceLinks: db.prepare(
      `SELECT raw_doc_id, raw_path, raw_revision, raw_hash, link_type
       FROM wiki_source_links WHERE wiki_doc_id = ? ORDER BY raw_path`
    ).all(row.id)
  };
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

function sourceLinkFreshness(doc, rows) {
  if (!doc || doc.layer !== 'wiki') return String(doc?.freshness_status || 'current');
  const stored = String(doc.freshness_status || 'current');
  if (stored === 'conflict') return 'conflict';
  const links = Array.isArray(rows) ? rows : [];
  if (links.some((row) => (
    Number(row.raw_exists ?? 1) === 0 ||
    Number(row.raw_revision || 1) !== Number(row.current_raw_revision || row.raw_revision || 1) ||
    String(row.raw_hash || '') !== String(row.current_raw_hash || '')
  ))) return 'needs_refresh';
  if (stored === 'draft_ready') return 'draft_ready';
  return links.length ? 'current' : stored;
}

function attachSourceLinkSummary(db, doc) {
  if (!doc) return doc;
  if (doc.layer === 'raw') {
    return { ...doc, ...sourceLinkSummaryForRaw(db, doc.path) };
  }
  const rows = db.prepare(
    `SELECT sl.raw_path, sl.raw_revision, sl.raw_hash, sl.link_type, sl.updated_at,
            CASE WHEN raw.id IS NULL THEN 0 ELSE 1 END AS raw_exists,
            raw.id AS current_raw_doc_id, raw.source_revision AS current_raw_revision,
            raw.content_hash AS current_raw_hash
     FROM wiki_source_links sl
     LEFT JOIN wiki_docs raw ON raw.path = sl.raw_path AND raw.layer = 'raw'
     WHERE sl.wiki_doc_id = ?
     ORDER BY sl.updated_at DESC, sl.raw_path ASC`
  ).all(doc.id);
  return {
    ...doc,
    status: doc.status === 'stale' ? 'active' : doc.status,
    freshness_status: sourceLinkFreshness(doc, rows),
    source_link_count: rows.length,
    linked_raw_paths: rows.map((row) => row.raw_path).filter(Boolean),
    source_links: rows
  };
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
      `SELECT sl.wiki_doc_id, sl.wiki_path, sl.raw_path, sl.raw_revision, sl.raw_hash, sl.link_type, sl.updated_at,
              CASE WHEN raw.id IS NULL THEN 0 ELSE 1 END AS raw_exists,
              raw.id AS current_raw_doc_id, raw.source_revision AS current_raw_revision,
              raw.content_hash AS current_raw_hash
       FROM wiki_source_links sl
       LEFT JOIN wiki_docs raw ON raw.path = sl.raw_path AND raw.layer = 'raw'
       WHERE sl.${columnName} IN (${marks})`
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
      updated_at: link.updated_at,
      raw_exists: link.raw_exists,
      current_raw_doc_id: link.current_raw_doc_id,
      current_raw_revision: link.current_raw_revision,
      current_raw_hash: link.current_raw_hash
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
      status: doc.status === 'stale' ? 'active' : doc.status,
      freshness_status: sourceLinkFreshness(doc, links),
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
    if (filter.parentPath) {
      const parentPath = normalizeTreeParentPath(filter.parentPath, filter.layer === 'raw' ? 'raw' : 'wiki');
      params.prefix = `${parentPath}/`;
      params.prefixEnd = pathPrefixEnd(params.prefix);
      params.restStart = params.prefix.length + 1;
      where.push("path >= @prefix AND path < @prefixEnd AND instr(substr(path, @restStart), '/') = 0");
    }
    if (Array.isArray(filter.paths)) {
      params.paths = JSON.stringify(filter.paths);
      where.push('path IN (SELECT value FROM json_each(@paths))');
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
    const direction = String(filter.sortDirection || '').trim() === 'desc' ? 'DESC' : 'ASC';
    const updatedDirection = String(filter.sortDirection || '').trim() === 'asc' ? 'ASC' : 'DESC';
    const orderSql = sort === 'title'
      ? `title ${direction}, path ASC`
      : sort === 'sidebar'
        ? "(CASE WHEN category != '' THEN category WHEN type != '' THEN type ELSE 'uncategorized' END) ASC, sort_order ASC, (length(path) - length(replace(path, '/', ''))) ASC, path ASC"
        : sort === 'source'
          ? `(SELECT COUNT(*) FROM wiki_source_links sl WHERE sl.wiki_doc_id = wiki_docs.id) ${updatedDirection}, updated_at DESC, path ASC`
          : `updated_at ${updatedDirection}, path ASC`;
    const sql = `SELECT ${columns} FROM wiki_docs ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY ${orderSql} LIMIT @limit OFFSET @offset`;
    params.limit = Math.max(1, Math.min(WIKI_LIST_DOCS_LIMIT_MAX, Number(filter.limit || WIKI_LIST_DOCS_DEFAULT_LIMIT)));
    params.offset = Math.max(0, Math.min(WIKI_LIST_DOCS_LIMIT_MAX, Number(filter.offset ?? filter.pageOffset ?? filter.page_offset ?? 0) || 0));
    return attachSourceLinkSummaries(db, db.prepare(sql).all(params).map((row) => rowToDoc(row)));
  });
}

// Keyset enumeration is independent of search ranking and its top-K limit.
// Hydrate freshness before counting a row: linked sources can invalidate Wiki text.
function listWikiEvidencePage(dataRoot, input: any = {}, config = {}) {
  return withDb(dataRoot, config, (db) => {
    const prefix = String(input.pathPrefix || 'wiki/');
    const limit = Math.max(1, Math.min(50, Number(input.limit || 25)));
    let after = String(input.afterPath || '');
    const approved = [];
    const query = db.prepare(`SELECT ${WIKI_LIST_DOCS_METADATA_COLUMNS} FROM wiki_docs
      WHERE layer = 'wiki' AND status IN ('active', 'stale') AND path > @after
        AND substr(path, 1, length(@prefix)) = @prefix
      ORDER BY path ASC LIMIT 100`);
    while (approved.length <= limit) {
      const rows = query.all({ after, prefix });
      if (!rows.length) break;
      for (const doc of attachSourceLinkSummaries(db, rows.map(rowToDoc))) {
        if (doc.status === 'active' && doc.freshness_status === 'current' && doc.path.endsWith('.md')) approved.push(doc);
        if (approved.length > limit) break;
      }
      after = rows.at(-1).path;
      if (rows.length < 100) break;
    }
    const hasMore = approved.length > limit;
    const documents = approved.slice(0, limit).map(doc => ({ path: doc.path, title: doc.title,
      revision: doc.revision, summary: String(doc.summary || '').slice(0, 500), source_uri: `wiki:${doc.path}` }));
    return { documents, pagination: { returned: documents.length, hasMore,
      nextAfterPath: hasMore ? documents.at(-1).path : null }, pathPrefix: prefix, consistency: 'live_keyset' };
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
    const sizeContract=require('../knowledge/wikiStoredSize').storedWikiSize(db,doc.id);
    return { ...doc, links, backlinks, claims, evidence, sourceEvidence,...(sizeContract ? {sizePolicy:sizeContract.sizePolicy} : {}) };
  });
}

module.exports = {
  WIKI_LIST_DOCS_LIMIT_MAX,
  WIKI_LIST_DOCS_METADATA_COLUMNS,
  pathPrefixEnd,
  docRevisionSnapshot,
  rowToDoc,
  sourceLinkFreshness,
  chunks,
  attachSourceLinkSummaries,
  listWikiDocs,
  listWikiEvidencePage,
  getWikiDoc
};
