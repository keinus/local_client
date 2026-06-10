const { listWikiDocs } = require('./wikiStore');

const KB_SOURCE_SYSTEM_PATHS = new Set(['schema.md', 'log.md']);

function compactWhitespace(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function clipText(text, maxChars = 420) {
  const value = compactWhitespace(text);
  if (!value) return '';
  if (value.length <= maxChars) return value;
  return `${value.slice(0, Math.max(0, maxChars - 3))}...`;
}

function normalizeSourceLayer(value, fallback = 'raw') {
  const layer = String(value || fallback || 'raw').trim();
  if (layer === 'wiki' || layer === 'raw') return layer;
  if (layer === 'all') return 'all';
  return fallback;
}

function isKbSourcePath(pathValue) {
  return !KB_SOURCE_SYSTEM_PATHS.has(String(pathValue || '').trim());
}

function wikiDocToSourceRow(row) {
  const path = String(row?.path || '').trim();
  const layer = String(row?.layer || '').trim();
  const body = String(row?.body_markdown || row?.bodyMarkdown || row?.body_text || '').trim();
  return {
    source_uri: path ? `wiki:${path}` : '',
    wiki_path: path,
    layer,
    source_type: layer === 'raw' ? 'raw_source' : 'wiki_page',
    title: String(row?.title || path || '').trim(),
    preview_text: clipText(row?.summary || body),
    content: body,
    body_markdown: body,
    body_text: String(row?.body_text || '').trim() || compactWhitespace(body),
    tags: Array.isArray(row?.tags) ? row.tags : [],
    updated_at: String(row?.updated_at || ''),
    source_revision: Number(row?.source_revision || 0),
    content_hash: String(row?.content_hash || '')
  };
}

function listWikiKbSources(dataRoot, input: any = {}, config = {}) {
  const sourceLayer = normalizeSourceLayer(input.sourceLayer || input.layer, 'raw');
  const query = String(input.query || '').trim();
  const limit = Math.max(1, Math.min(2000, Number(input.limit || 1000)));
  const layers = sourceLayer === 'all' ? ['raw', 'wiki'] : [sourceLayer];
  const rows = [];
  for (const layer of layers) {
    rows.push(
      ...listWikiDocs(dataRoot, {
        layer,
        status: 'active',
        query,
        limit,
        includeBody: true
      }, config)
    );
  }
  return rows
    .map(wikiDocToSourceRow)
    .filter((row) => row.source_uri && row.content && (row.layer === 'raw' || isKbSourcePath(row.wiki_path)))
    .sort((a, b) => (
      String(a.title || '').localeCompare(String(b.title || ''), 'ko') ||
      String(a.source_uri || '').localeCompare(String(b.source_uri || ''), 'ko')
    ))
    .slice(0, limit);
}

module.exports = {
  listWikiKbSources,
  normalizeSourceLayer,
  wikiDocToSourceRow
};
