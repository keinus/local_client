const { kbZipError } = require('./kbZipCodec');
const path = require('node:path');
const {
  titleFromMarkdown,
  assertSafeWikiPath,
  splitTags,
  tagsFromRow
} = require('./documentFields');
const { sha256 } = require('./rowValues');

const KB_ZIP_SCHEMA_VERSION = 2;

function assertKbDocPath(value) {
  const docPath = assertSafeWikiPath(value);
  if (docPath !== 'schema.md' && !docPath.startsWith('raw/') && !docPath.startsWith('wiki/')) {
    throw kbZipError('kb_zip_doc_path_unsupported', docPath);
  }
  return docPath;
}

function rowTags(row) {
  return tagsFromRow(row);
}

function kbDocManifest(row) {
  return {
    layer: row.layer,
    type: row.type,
    path: row.path,
    category: row.category,
    sortOrder: Number(row.sort_order || 0),
    title: row.title,
    sourceUri: row.source_uri,
    mimeType: row.mime_type,
    outputFormat: row.output_format,
    summary: row.summary,
    tags: rowTags(row),
    status: row.status,
    managementMode: row.management_mode,
    freshnessStatus: row.freshness_status,
    immutable: Number(row.immutable || 0) ? 1 : 0,
    sourceRevision: Number(row.source_revision || 1),
    revision: Number(row.revision || 1),
    contentHash: row.content_hash,
    ...(row.last_reviewed_at ? { lastReviewedAt: row.last_reviewed_at } : {})
  };
}

function parseKbZipManifest(entries) {
  const manifestBuffer = entries.get('kb-export.json');
  if (!manifestBuffer) throw kbZipError('kb_zip_manifest_missing');
  let manifest;
  try {
    manifest = JSON.parse(manifestBuffer.toString('utf8'));
  } catch (err) {
    throw kbZipError('kb_zip_manifest_invalid', String(err?.message || err || 'invalid_json'));
  }
  if (![1, KB_ZIP_SCHEMA_VERSION].includes(Number(manifest?.schemaVersion || 0))) {
    throw kbZipError('kb_zip_schema_unsupported', String(manifest?.schemaVersion || 'missing'));
  }
  if (!Array.isArray(manifest.docs)) throw kbZipError('kb_zip_manifest_invalid', 'docs_required');
  return manifest;
}

function normalizeKbImportConflictPolicy(input: any = {}) {
  const policy = String(input.conflictPolicy || input.conflict_policy || 'overwrite').trim() || 'overwrite';
  if (!new Set(['overwrite', 'skip']).has(policy)) throw new Error(`invalid_kb_import_conflict_policy:${policy}`);
  return policy;
}

function kbManifestDocPath(doc) {
  return assertKbDocPath(String(doc?.path || '').trim());
}

function validateKbZipEntries(entries, manifest) {
  const docPaths = new Set();
  for (const doc of manifest.docs) {
    const docPath = kbManifestDocPath(doc);
    const layer = docPath === 'schema.md' ? 'schema' : docPath.split('/')[0];
    if (String(doc?.layer || '').trim() !== layer) throw kbZipError('kb_zip_doc_layer_invalid', docPath);
    if (docPaths.has(docPath)) throw kbZipError('kb_zip_entry_duplicate', docPath);
    docPaths.add(docPath);
  }
  for (const entryName of entries.keys()) {
    if (entryName === 'kb-export.json') continue;
    const docPath = assertKbDocPath(entryName);
    if (!docPaths.has(docPath)) throw kbZipError('kb_zip_entry_unexpected', docPath);
  }
  for (const docPathValue of docPaths) {
    const docPath = String(docPathValue || '');
    if (!entries.has(docPath)) throw kbZipError('kb_zip_doc_body_missing', docPath);
  }
}

function importKbTags(doc) {
  return Array.isArray(doc?.tags) ? doc.tags : splitTags(doc?.tags || []);
}

function importKbDocInput(doc, entries) {
  const layer = String(doc?.layer || '').trim();
  const pathValue = kbManifestDocPath(doc);
  const bodyMarkdown = entries.get(pathValue).toString('utf8');
  return {
    layer,
    type: String(doc?.type || (layer === 'raw' ? 'source' : layer === 'schema' ? 'schema' : 'concept')).trim() || (layer === 'raw' ? 'source' : layer === 'schema' ? 'schema' : 'concept'),
    path: pathValue,
    category: String(doc?.category || '').trim(),
    sortOrder: Math.max(0, Math.floor(Number(doc?.sortOrder ?? doc?.sort_order ?? 0) || 0)),
    title: String(doc?.title || titleFromMarkdown(bodyMarkdown, path.basename(pathValue, '.md'))).trim(),
    sourceUri: String(doc?.sourceUri || doc?.source_uri || '').trim(),
    mimeType: String(doc?.mimeType || doc?.mime_type || 'text/markdown').trim() || 'text/markdown',
    outputFormat: String(doc?.outputFormat || doc?.output_format || 'markdown').trim() || 'markdown',
    summary: String(doc?.summary || '').trim(),
    tags: importKbTags(doc),
    status: String(doc?.status || 'active').trim() || 'active',
    managementMode: String(doc?.managementMode || doc?.management_mode || (layer === 'wiki' ? 'hybrid' : layer === 'raw' ? 'source' : 'system')).trim(),
    freshnessStatus: String(doc?.freshnessStatus || doc?.freshness_status || 'current').trim(),
    sourceRevision: Math.max(1, Number(doc?.sourceRevision || doc?.source_revision || 1) || 1),
    revision: Math.max(1, Number(doc?.revision || 1) || 1),
    bodyMarkdown
  };
}

function kbImportDocMatchesExisting(existing, inputDoc, manifestDoc: any = {}) {
  if (!existing) return false;
  const bodyMarkdown = String(inputDoc?.bodyMarkdown || inputDoc?.body_markdown || '');
  const expectedTags = Array.isArray(inputDoc?.tags) ? inputDoc.tags.map((tag) => String(tag || '').trim()).filter(Boolean) : [];
  const existingTags = tagsFromRow(existing);
  const importedSourceRevision = Math.max(
    1,
    Number(manifestDoc?.sourceRevision || manifestDoc?.source_revision || inputDoc?.sourceRevision || 1) || 1
  );
  return (
    existing.body_markdown === bodyMarkdown &&
    existing.content_hash === sha256(bodyMarkdown) &&
    String(existing.type || '') === String(inputDoc?.type || '') &&
    String(existing.category || '') === String(inputDoc?.category || '') &&
    Number(existing.sort_order || 0) === Number(inputDoc?.sortOrder || 0) &&
    String(existing.title || '') === String(inputDoc?.title || '') &&
    String(existing.source_uri || '') === String(inputDoc?.sourceUri || '') &&
    String(existing.mime_type || '') === String(inputDoc?.mimeType || '') &&
    String(existing.output_format || '') === String(inputDoc?.outputFormat || '') &&
    String(existing.summary || '') === String(inputDoc?.summary || '') &&
    String(existing.status || '') === String(inputDoc?.status || '') &&
    String(existing.management_mode || '') === String(inputDoc?.managementMode || '') &&
    String(existing.freshness_status || '') === String(inputDoc?.freshnessStatus || '') &&
    JSON.stringify(existingTags) === JSON.stringify(expectedTags) &&
    importedSourceRevision <= Number(existing.source_revision || 1)
  );
}

function groupedByDocPath(rows) {
  const map = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const docPath = String(row?.docPath || row?.doc_path || row?.wikiPath || row?.wiki_path || '').trim();
    if (!docPath) continue;
    const list = map.get(docPath) || [];
    list.push(row);
    map.set(docPath, list);
  }
  return map;
}

function sourceLinksByWikiPath(rows) {
  const map = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const wikiPath = String(row?.wikiPath || row?.wiki_path || '').trim();
    if (!wikiPath) continue;
    const list = map.get(wikiPath) || [];
    list.push(row);
    map.set(wikiPath, list);
  }
  return map;
}

function normalizeKbClaims(rows) {
  return (Array.isArray(rows) ? rows : []).map((row) => ({
    claimId: String(row?.claimId || row?.claim_id || '').trim(),
    claimText: String(row?.claimText || row?.claim_text || '').trim(),
    claimType: String(row?.claimType || row?.claim_type || 'assertion').trim() || 'assertion',
    confidence: Number(row?.confidence ?? 1),
    status: String(row?.status || 'active').trim() || 'active'
  })).filter((row) => row.claimId && row.claimText);
}

function docsForKbLayer(manifest, layer) {
  return manifest.docs.filter((doc) => String(doc?.layer || '').trim() === layer);
}

module.exports = {
  KB_ZIP_SCHEMA_VERSION,
  assertKbDocPath,
  kbDocManifest,
  parseKbZipManifest,
  normalizeKbImportConflictPolicy,
  validateKbZipEntries,
  importKbDocInput,
  kbImportDocMatchesExisting,
  groupedByDocPath,
  sourceLinksByWikiPath,
  normalizeKbClaims,
  docsForKbLayer
};
