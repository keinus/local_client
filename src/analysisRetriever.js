const { getDocHits } = require('./ragRetrievers');
const { buildSearchFingerprint, scoreTextQuery, buildCenteredExcerpt, findBestMatchOffsets, unique } = require('./textNormalization');

function clipText(text, maxChars = 260) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  if (!value) return '';
  if (value.length <= maxChars) return value;
  return `${value.slice(0, Math.max(0, maxChars - 3))}...`;
}

function pushExcerpt(group, text) {
  const clipped = clipText(text);
  if (!clipped) return;
  const next = unique([...(group.representative_excerpts || []), clipped]).slice(0, 6);
  group.representative_excerpts = next;
}

function createGroup(sourceUri, seed = {}) {
  return {
    source_uri: sourceUri,
    title: String(seed.title || ''),
    source_type: String(seed.source_type || ''),
    updated_at: String(seed.updated_at || ''),
    max_score: 0,
    aggregate_score: 0,
    hit_count: 0,
    query_hit_count: 0,
    query_hits: [],
    matched_chunk_ids: [],
    representative_excerpts: [],
    retrieval_warning: ''
  };
}

function mergeHitIntoGroup(group, hit, subquery) {
  const score = Number(hit?.rerank_score ?? hit?.score ?? 0);
  group.title = String(group.title || hit?.title || '');
  group.max_score = Math.max(group.max_score, score);
  group.aggregate_score += score;
  group.hit_count += 1;
  group.query_hits.push({
    subquery_id: String(subquery?.id || ''),
    text: String(subquery?.text || ''),
    purpose: String(subquery?.purpose || ''),
    score
  });
  group.query_hit_count = new Set(group.query_hits.map((row) => row.subquery_id)).size;
  group.matched_chunk_ids = unique([
    ...(group.matched_chunk_ids || []),
    ...(Array.isArray(hit?.matched_chunk_ids) ? hit.matched_chunk_ids : []),
    String(hit?.matched_child_id || '').trim()
  ]).filter(Boolean);
  if (!group.retrieval_warning) {
    group.retrieval_warning = String(hit?.retrieval_warning || '');
  }
  pushExcerpt(group, hit?.matched_child_excerpt || hit?.excerpt || hit?.text || hit?.retrieval_text || '');
}

function buildLexicalFallbackGroups(sourceRows, subquery, limit, allowedSourceUris) {
  const queryFingerprint = buildSearchFingerprint(subquery?.text || '', { maxTokens: 48, dropStopwords: true });
  return (Array.isArray(sourceRows) ? sourceRows : [])
    .filter((row) => !allowedSourceUris || allowedSourceUris.has(String(row?.source_uri || '')))
    .map((row) => {
      const sourceText = [
        row?.title,
        row?.preview_text,
        row?.content,
        ...(Array.isArray(row?.tags) ? row.tags : [])
      ].join('\n');
      const score = scoreTextQuery(sourceText, queryFingerprint, {
        tokenWeight: 2.4,
        exactWeight: 1.1,
        ngramWeight: 0.05
      });
      return {
        source_uri: String(row?.source_uri || ''),
        title: String(row?.title || ''),
        source_type: String(row?.source_type || ''),
        updated_at: String(row?.updated_at || ''),
        raw_score: Number(score.score || 0),
        excerpt:
          row?.preview_text ||
          buildCenteredExcerpt(String(row?.content || ''), findBestMatchOffsets(String(row?.content || ''), queryFingerprint), 240)
      };
    })
    .filter((row) => row.source_uri && Number(row.raw_score || 0) > 0)
    .sort((a, b) => Number(b.raw_score || 0) - Number(a.raw_score || 0))
    .slice(0, limit);
}

async function retrieveAnalysisCandidates({
  dataRoot,
  kbId,
  sourceRows,
  subqueries,
  maxSources,
  ragConfig,
  upstreamConfig,
  docStoreMode,
  allowedSourceUris,
  skipSourceUris
}) {
  const groups = new Map();
  const retrieval_summary = [];
  const allowedSet =
    allowedSourceUris instanceof Set
      ? allowedSourceUris
      : Array.isArray(allowedSourceUris)
        ? new Set(allowedSourceUris.map((value) => String(value || '')))
        : null;
  const skipSet =
    skipSourceUris instanceof Set
      ? skipSourceUris
      : Array.isArray(skipSourceUris)
        ? new Set(skipSourceUris.map((value) => String(value || '')))
        : new Set();

  for (const subquery of Array.isArray(subqueries) ? subqueries : []) {
    const q = String(subquery?.text || '').trim();
    if (!q) continue;
    let hits = [];
    try {
      hits = await getDocHits(dataRoot, kbId, q, Math.max(6, Math.min(Number(maxSources || 20), 12)), {
        mode: docStoreMode,
        ragConfig,
        upstreamConfig
      });
    } catch {
      hits = [];
    }

    const filteredHits = (Array.isArray(hits) ? hits : []).filter((hit) => {
      const sourceUri = String(hit?.source_uri || '');
      if (!sourceUri) return false;
      if (allowedSet && !allowedSet.has(sourceUri)) return false;
      if (skipSet.has(sourceUri)) return false;
      return true;
    });

    let usedFallback = false;
    if (!filteredHits.length) {
      usedFallback = true;
      const lexicalRows = buildLexicalFallbackGroups(
        sourceRows,
        subquery,
        Math.max(4, Math.min(Number(maxSources || 20), 10)),
        allowedSet
      );
      for (const row of lexicalRows) {
        if (skipSet.has(row.source_uri)) continue;
        const group = groups.get(row.source_uri) || createGroup(row.source_uri, row);
        mergeHitIntoGroup(
          group,
          {
            source_uri: row.source_uri,
            title: row.title,
            score: row.raw_score,
            excerpt: row.excerpt,
            matched_chunk_ids: []
          },
          subquery
        );
        groups.set(row.source_uri, group);
      }
      retrieval_summary.push({
        subquery_id: String(subquery.id || ''),
        query: q,
        purpose: String(subquery.purpose || ''),
        hit_count: lexicalRows.length,
        backend: 'lexical_source_fallback'
      });
      continue;
    }

    for (const hit of filteredHits) {
      const sourceUri = String(hit?.source_uri || '');
      if (!sourceUri) continue;
      const group = groups.get(sourceUri) || createGroup(sourceUri, hit);
      mergeHitIntoGroup(group, hit, subquery);
      groups.set(sourceUri, group);
    }

    retrieval_summary.push({
      subquery_id: String(subquery.id || ''),
      query: q,
      purpose: String(subquery.purpose || ''),
      hit_count: filteredHits.length,
      backend: usedFallback ? 'lexical_source_fallback' : String(filteredHits[0]?.dense_backend || 'hybrid')
    });
  }

  const candidate_groups = [...groups.values()]
    .sort((a, b) => {
      const qdiff = Number(b.query_hit_count || 0) - Number(a.query_hit_count || 0);
      if (qdiff) return qdiff;
      const agg = Number(b.aggregate_score || 0) - Number(a.aggregate_score || 0);
      if (agg) return agg;
      const max = Number(b.max_score || 0) - Number(a.max_score || 0);
      if (max) return max;
      const hit = Number(b.hit_count || 0) - Number(a.hit_count || 0);
      if (hit) return hit;
      return String(a.source_uri || '').localeCompare(String(b.source_uri || ''));
    })
    .slice(0, Math.max(1, Number(maxSources || 20)));

  return {
    candidate_groups,
    retrieval_summary
  };
}

module.exports = {
  retrieveAnalysisCandidates
};
