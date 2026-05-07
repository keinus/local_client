const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const WIKI_VECTOR_DIMS = 64;
const WIKI_VECTOR_MODEL_ID = 'local-lexical-wiki-vector-v1';

function escapeSqlString(value) {
  return String(value || '').replace(/'/g, "''");
}

function wikiVectorDir(dataRoot) {
  return path.join(String(dataRoot || ''), 'lancedb', 'wiki_vectors');
}

function tryLoadLanceModule() {
  const candidates = ['@lancedb/lancedb', 'vectordb'];
  const errors = [];
  for (const name of candidates) {
    try {
      // eslint-disable-next-line import/no-dynamic-require, global-require
      const mod = require(name);
      const connect = mod?.connect || mod?.default?.connect;
      if (typeof connect === 'function') {
        return { loaded: { name, connect }, errors };
      }
      errors.push(`${name}: connect export missing`);
    } catch (err) {
      errors.push(`${name}: ${err && err.message ? err.message : String(err)}`);
    }
  }
  return { loaded: null, errors };
}

function getWikiVectorSupportStatus() {
  const result = tryLoadLanceModule();
  return result.loaded
    ? { ok: true, loadedName: result.loaded.name, errors: [] }
    : { ok: false, loadedName: null, errors: result.errors };
}

function buildWikiVectorText(doc) {
  return [
    doc?.title,
    doc?.summary,
    doc?.tags_text,
    String(doc?.body_text || doc?.body_markdown || '').slice(0, 12000)
  ].map((value) => String(value || '').trim()).filter(Boolean).join('\n\n');
}

function wikiVectorHash(doc) {
  return crypto.createHash('sha256').update(`${WIKI_VECTOR_MODEL_ID}\n${buildWikiVectorText(doc)}`).digest('hex');
}

function hashToken(token) {
  const digest = crypto.createHash('sha256').update(String(token || '')).digest();
  return digest.readUInt32BE(0);
}

function lexicalVector(text, dims = WIKI_VECTOR_DIMS) {
  const vector = Array.from({ length: dims }, () => 0);
  const tokens = String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9가-힣_./-]+/)
    .map((token) => token.trim())
    .filter(Boolean)
    .slice(0, 2000);
  for (const token of tokens) {
    const h = hashToken(token);
    const index = h % dims;
    vector[index] += (h & 1) ? 1 : -1;
  }
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0)) || 1;
  return vector.map((value) => value / norm);
}

async function openWikiVectorDb(dataRoot) {
  const result = tryLoadLanceModule();
  if (!result.loaded) {
    const detail = result.errors.slice(0, 3).join(' | ');
    throw new Error(detail ? `wiki_lancedb_unavailable:${detail}` : 'wiki_lancedb_unavailable');
  }
  const dir = wikiVectorDir(dataRoot);
  fs.mkdirSync(dir, { recursive: true });
  return result.loaded.connect(dir);
}

async function getOrCreateWikiTable(db) {
  const names = (await db.tableNames()) || [];
  if (names.includes('wiki_docs')) {
    return db.openTable('wiki_docs');
  }
  const seed = [{
    doc_id: '__seed__',
    path: '__seed__',
    layer: 'system',
    type: 'seed',
    output_format: 'markdown',
    title: '',
    summary: '',
    text: '',
    content_hash: '',
    vector_hash: '',
    updated_at: '',
    vector: lexicalVector('__seed__')
  }];
  const table = await db.createTable('wiki_docs', seed);
  if (typeof table.delete === 'function') {
    await table.delete("doc_id = '__seed__'");
  }
  return table;
}

function rowForDoc(doc) {
  const text = buildWikiVectorText(doc);
  return {
    doc_id: String(doc.id || ''),
    path: String(doc.path || ''),
    layer: String(doc.layer || ''),
    type: String(doc.type || ''),
    output_format: String(doc.output_format || 'markdown'),
    title: String(doc.title || ''),
    summary: String(doc.summary || ''),
    text,
    content_hash: String(doc.content_hash || ''),
    vector_hash: wikiVectorHash(doc),
    updated_at: String(doc.updated_at || ''),
    vector: lexicalVector(text)
  };
}

async function upsertWikiVectorDoc(dataRoot, doc) {
  const db = await openWikiVectorDb(dataRoot);
  const table = await getOrCreateWikiTable(db);
  const row = rowForDoc(doc);
  if (typeof table.delete === 'function') {
    await table.delete(`doc_id = '${escapeSqlString(row.doc_id)}'`);
  }
  if (typeof table.add !== 'function') {
    throw new Error('wiki_lancedb_add_unavailable');
  }
  await table.add([row]);
  return { ok: true, doc_id: row.doc_id, vector_hash: row.vector_hash };
}

async function deleteWikiVectorDoc(dataRoot, docId) {
  const db = await openWikiVectorDb(dataRoot);
  const table = await getOrCreateWikiTable(db);
  if (typeof table.delete !== 'function') {
    throw new Error('wiki_lancedb_delete_unavailable');
  }
  await table.delete(`doc_id = '${escapeSqlString(docId)}'`);
  return { ok: true, doc_id: String(docId || '') };
}

async function searchWikiVectorDocs(dataRoot, query, options: any = {}) {
  const db = await openWikiVectorDb(dataRoot);
  const table = await getOrCreateWikiTable(db);
  if (typeof table.search !== 'function') {
    throw new Error('wiki_lancedb_search_unavailable');
  }
  const limit = Math.max(1, Math.min(100, Number(options.limit || 20)));
  const vector = lexicalVector(query);
  const rows = await table.search(vector).limit(limit).toArray();
  return rows
    .filter((row) => String(row?.doc_id || '') !== '__seed__')
    .map((row, index) => ({
      doc_id: String(row.doc_id || ''),
      path: String(row.path || ''),
      layer: String(row.layer || ''),
      type: String(row.type || ''),
      title: String(row.title || ''),
      summary: String(row.summary || ''),
      vector_hash: String(row.vector_hash || ''),
      score: Number.isFinite(Number(row._distance)) ? Number(row._distance) : index
    }));
}

module.exports = {
  WIKI_VECTOR_DIMS,
  WIKI_VECTOR_MODEL_ID,
  wikiVectorDir,
  getWikiVectorSupportStatus,
  buildWikiVectorText,
  wikiVectorHash,
  lexicalVector,
  upsertWikiVectorDoc,
  deleteWikiVectorDoc,
  searchWikiVectorDocs
};
