function normalizeRagCitationId(value) {
  const match = String(value || '').trim().match(/^D(\d+)$/i);
  return match ? `D${Number(match[1])}` : '';
}

function isRagCitationSeparatorText(value) {
  const stripped = String(value || '')
    .replace(/\band\b/gi, '')
    .replace(/및|그리고|와|과/g, '')
    .replace(/[\s,;:/\\|&+·ㆍ、，.。-]+/g, '');
  return stripped.length === 0;
}

function usedRagCitationIds(markdown) {
  const out = new Set();
  const groups = String(markdown || '').matchAll(/\[([^\[\]\n]{1,160})\]|【([^【】\n]{1,160})】/g);
  for (const group of groups) {
    const inner = String(group[1] || group[2] || '');
    const tokens = [...inner.matchAll(/\bD\d{1,4}\b/gi)];
    if (!tokens.length) continue;
    if (!isRagCitationSeparatorText(inner.replace(/\bD\d{1,4}\b/gi, ''))) continue;
    tokens.forEach((token) => {
      const citationId = normalizeRagCitationId(token[0]);
      if (citationId) out.add(citationId);
    });
  }
  return out;
}

function wikiPathFromCitation(citation) {
  const sourceUri = String(citation?.source_uri || '').trim();
  if (sourceUri.startsWith('wiki:')) return sourceUri.slice(5);
  if (sourceUri) return '';
  const sectionPath = String(citation?.section_path || '').trim();
  if (sectionPath) return sectionPath;
  return '';
}

function buildRagCitationMap(trace, markdown) {
  const rows = Array.isArray(trace?.included_hits) ? trace.included_hits : [];
  if (!rows.length) return {};
  const usedIds = usedRagCitationIds(markdown);
  const out = {};
  for (const row of rows) {
    const citationId = normalizeRagCitationId(row?.citation_id);
    if (!citationId || !usedIds.has(citationId)) continue;
    out[citationId] = {
      citation_id: citationId,
      packed_excerpt: typeof row.packed_excerpt === 'string' ? row.packed_excerpt : '',
      wiki_doc_id: String(row.wiki_doc_id || ''),
      wiki_revision: Number(row.wiki_revision) || 0,
      source_uri: String(row?.source_uri || ''),
      title: String(row?.title || ''),
      section_path: String(row?.section_path || ''),
      matched_child_id: String(row?.matched_child_id || ''),
      start_line: Number(row?.start_line || 0),
      end_line: Number(row?.end_line || 0),
      pack: String(row?.pack || ''),
      score: Number(row?.score || 0),
      source_type: String(row?.source_type || ''),
      mcp_server_id: String(row?.mcp_server_id || ''),
      mcp_server_title: String(row?.mcp_server_title || ''),
      mcp_tool_name: String(row?.mcp_tool_name || ''),
      wiki_path: wikiPathFromCitation(row)
    };
  }
  return out;
}

function buildMarkdownCitationMap(markdown) {
  const out = {};
  String(markdown || '').split(/\r?\n/).forEach((line) => {
    const citationIds = [...new Set(
      [...String(line || '').matchAll(/\bD\d{1,4}\b/gi)]
        .map((match) => normalizeRagCitationId(match[0]))
        .filter(Boolean)
    )];
    const wikiMatch = line.match(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/);
    if (!citationIds.length || !wikiMatch) return;
    const wikiPath = String(wikiMatch[1] || '').trim();
    if (!wikiPath) return;
    const lineMatch = line.match(/\bL(\d+)-(\d+)\b/i);
    citationIds.forEach((citationId) => {
      out[citationId] = {
        citation_id: citationId,
        source_uri: `wiki:${wikiPath}`,
        title: String(wikiMatch[2] || wikiPath).trim(),
        section_path: '',
        matched_child_id: '',
        start_line: lineMatch ? Number(lineMatch[1] || 0) : 0,
        end_line: lineMatch ? Number(lineMatch[2] || 0) : 0,
        pack: 'kb-generation',
        score: 0,
        wiki_path: wikiPath
      };
    });
  });
  return out;
}

module.exports = {
  normalizeRagCitationId,
  isRagCitationSeparatorText,
  usedRagCitationIds,
  wikiPathFromCitation,
  buildRagCitationMap,
  buildMarkdownCitationMap
};
