function normalizeStringArray(value): string[] {
  const values: any[] = Array.isArray(value)
    ? value
    : value && typeof value.toArray === 'function'
      ? value.toArray()
      : value && typeof value !== 'string' && typeof value[Symbol.iterator] === 'function'
        ? Array.from(value) as any[]
        : value == null ? [] : [value];
  return [...new Set(values
    .map((item) => String(item || '').trim())
    .filter(Boolean))];
}

function matchedChunkRows(candidate, fetchedRows, head, maxChunks) {
  const currentRevision = Number(head.current_revision || 0);
  const byId = new Map((Array.isArray(fetchedRows) ? fetchedRows : [])
    .filter((row) => String(row.doc_id || '') === String(head.doc_id || ''))
    .filter((row) => Number(row.revision || 0) === currentRevision)
    .map((row) => [String(row.chunk_id || ''), row]));
  const requested = (Array.isArray(candidate?.matched_chunks) ? candidate.matched_chunks : [])
    .filter((chunk) => Number(chunk.revision || currentRevision) === currentRevision);
  const orderedIds = requested.map((chunk) => String(chunk.chunk_id || '')).filter(Boolean);
  const fallbackRows = Array.from(byId.values()).sort((a, b) => Number(a.chunk_index || 0) - Number(b.chunk_index || 0));
  const selected = [];
  for (const chunkId of orderedIds) {
    const row = byId.get(chunkId);
    if (row && !selected.includes(row)) selected.push(row);
  }
  for (const row of fallbackRows) {
    if (selected.length >= maxChunks) break;
    if (!selected.includes(row)) selected.push(row);
  }
  const sourceByChunk = new Map(requested.map((chunk) => [String(chunk.chunk_id || ''), chunk]));
  return selected.slice(0, maxChunks).map((row) => {
    const evidence: any = sourceByChunk.get(String(row.chunk_id || '')) || {};
    return {
      chunk_id: String(row.chunk_id || ''),
      chunk_index: Number(row.chunk_index || 0),
      heading: String(row.heading || ''),
      text: String(row.chunk_text || ''),
      char_start: Number(row.char_start || 0),
      char_end: Number(row.char_end || 0),
      start_line: Number(row.start_line || 1),
      end_line: Number(row.end_line || 1),
      score: Number(candidate.search_score || 0),
      sources: Array.isArray(evidence.sources) && evidence.sources.length
        ? evidence.sources
        : Array.isArray(candidate.search_sources) ? candidate.search_sources : []
    };
  });
}

function validateWikiSearchCandidates(candidates, headById, allowHead) {
  return candidates.filter((candidate) => {
    const head = headById.get(String(candidate.doc_id || ''));
    if (!allowHead(head)) return false;
    const revisions = (candidate.matched_chunks || []).map((chunk) => Number(chunk.revision || 0)).filter((value) => value > 0);
    return !revisions.length || revisions.some((value) => value === Number(head.current_revision || 0));
  });
}

function buildWikiSearchHits(validated, headById, fetchedRows, maxChunksPerDoc) {
  return validated.map((candidate) => {
    const head = headById.get(String(candidate.doc_id || ''));
    const graphIds = new Set((candidate.matched_chunks || []).map(chunk => chunk.chunk_id));
    const matchedChunks = matchedChunkRows(candidate, candidate.search_tier === 'graph_expand'
      ? fetchedRows.filter(row => graphIds.has(row.chunk_id)) : fetchedRows,
    head, candidate.search_tier === 'graph_expand' ? 1 : maxChunksPerDoc);
    const retrievalText = matchedChunks.map((chunk) => {
      const heading = String(chunk.heading || '').trim();
      return heading ? `## ${heading}\n\n${chunk.text}` : chunk.text;
    }).filter(Boolean).join('\n\n');
    return {
      ...candidate,
      ...head,
      id: String(head.doc_id || ''),
      doc_id: String(head.doc_id || ''),
      revision: Number(head.current_revision || 0),
      type: String(head.doc_type || ''),
      tags: normalizeStringArray(head.tags),
      matched_chunks: matchedChunks,
      retrieval_text: retrievalText || String(head.summary || '')
    };
  }).filter(hit => hit.search_tier !== 'graph_expand' || hit.matched_chunks.length > 0);
}

module.exports = { normalizeStringArray, matchedChunkRows, validateWikiSearchCandidates, buildWikiSearchHits };
