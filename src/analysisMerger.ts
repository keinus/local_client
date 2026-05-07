const { buildSearchFingerprint, unique } = require('./textNormalization');
const { resolveAgenticAnalysisRuntime } = require('./ragOptions');
const { canUseModelRuntime, modelJsonChat } = require('./analysisModel');

function normalizeValues(values, maxItems = 12) {
  return unique((Array.isArray(values) ? values : []).map((value) => String(value || '').trim()).filter(Boolean)).slice(0, maxItems);
}

function topCounts(rows, key, maxItems = 12) {
  const counts = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    for (const value of Array.isArray(row?.[key]) ? row[key] : []) {
      const normalized = String(value || '').trim();
      if (!normalized) continue;
      counts.set(normalized, Number(counts.get(normalized) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => Number(b[1]) - Number(a[1]) || String(a[0]).localeCompare(String(b[0])))
    .slice(0, maxItems)
    .map(([value]) => value);
}

function jaccardScore(a, b) {
  const left = new Set(buildSearchFingerprint(a, { maxTokens: 48, dropStopwords: true }).tokens);
  const right = new Set(buildSearchFingerprint(b, { maxTokens: 48, dropStopwords: true }).tokens);
  if (!left.size || !right.size) return 0;
  let overlap = 0;
  for (const token of left) {
    if (right.has(token)) overlap += 1;
  }
  return overlap / (left.size + right.size - overlap);
}

function buildDuplicateClusters(sourceResults) {
  const adjacency = new Map();
  const reasons = new Map();
  const rows = Array.isArray(sourceResults) ? sourceResults : [];
  for (const row of rows) {
    adjacency.set(String(row?.source_uri || ''), new Set());
  }

  for (let i = 0; i < rows.length; i += 1) {
    for (let j = i + 1; j < rows.length; j += 1) {
      const left = rows[i];
      const right = rows[j];
      const leftText = [left.analysis_summary, ...(left.analysis_tags || []), ...(left.analysis_topics || [])].join(' ');
      const rightText = [right.analysis_summary, ...(right.analysis_tags || []), ...(right.analysis_topics || [])].join(' ');
      const score = jaccardScore(leftText, rightText);
      if (score < 0.58) continue;
      const leftUri = String(left.source_uri || '');
      const rightUri = String(right.source_uri || '');
      adjacency.get(leftUri)?.add(rightUri);
      adjacency.get(rightUri)?.add(leftUri);
      reasons.set(`${leftUri}::${rightUri}`, score);
      reasons.set(`${rightUri}::${leftUri}`, score);
    }
  }

  const visited = new Set();
  const clusters = [];
  for (const row of rows) {
    const sourceUri = String(row?.source_uri || '');
    if (!sourceUri || visited.has(sourceUri) || !(adjacency.get(sourceUri)?.size > 0)) continue;
    const stack = [sourceUri];
    const members = [];
    visited.add(sourceUri);
    while (stack.length) {
      const current = stack.pop();
      members.push(current);
      for (const next of adjacency.get(current) || []) {
        if (visited.has(next)) continue;
        visited.add(next);
        stack.push(next);
      }
    }
    const clusterScores = [];
    for (let i = 0; i < members.length; i += 1) {
      for (let j = i + 1; j < members.length; j += 1) {
        clusterScores.push(Number(reasons.get(`${members[i]}::${members[j]}`) || 0));
      }
    }
    clusters.push({
      cluster_id: `dup-${clusters.length + 1}`,
      members: members.sort(),
      reason: 'high semantic overlap',
      confidence:
        clusterScores.length > 0
          ? Number((clusterScores.reduce((acc, value) => acc + value, 0) / clusterScores.length).toFixed(4))
          : 0.6
    });
  }
  return clusters;
}

function buildHeuristicGlobalSummary(sourceResults, topTopics, topEntities) {
  const summaries = (Array.isArray(sourceResults) ? sourceResults : [])
    .map((row) => String(row?.analysis_summary || '').trim())
    .filter(Boolean)
    .slice(0, 6);
  const first = summaries[0] || '문서 KB를 분석했습니다.';
  const topicText = topTopics.length ? `주요 주제는 ${topTopics.slice(0, 5).join(', ')} 입니다.` : '';
  const entityText = topEntities.length ? `중요 엔티티는 ${topEntities.slice(0, 5).join(', ')} 입니다.` : '';
  return [first, topicText, entityText].filter(Boolean).join(' ');
}

async function buildGlobalSummary(sourceResults, topTopics, topEntities, runtime) {
  if (!canUseModelRuntime(runtime) || !runtime.enableGlobalSummary) {
    return buildHeuristicGlobalSummary(sourceResults, topTopics, topEntities);
  }

  const compactInput = (Array.isArray(sourceResults) ? sourceResults : [])
    .slice(0, 12)
    .map(
      (row, index) =>
        `[${index + 1}] ${row.source_uri}\nsummary=${row.analysis_summary}\ntags=${(row.analysis_tags || []).join(', ')}\ntopics=${(row.analysis_topics || []).join(', ')}`
    )
    .join('\n\n');

  try {
    const raw = await modelJsonChat({
      runtime,
      timeoutCode: 'agentic_analysis_global_summary_timeout',
      systemPrompt:
        'You synthesize concise global summaries for a document knowledge base analysis. Return JSON only.',
      userPrompt: [
        'Return strict JSON only.',
        'JSON schema: {"global_summary":"..."}',
        `Top topics: ${topTopics.join(', ')}`,
        `Top entities: ${topEntities.join(', ')}`,
        `Sources:\n${compactInput}`
      ].join('\n')
    });
    const summary = String(raw?.global_summary || '').trim();
    return summary || buildHeuristicGlobalSummary(sourceResults, topTopics, topEntities);
  } catch {
    return buildHeuristicGlobalSummary(sourceResults, topTopics, topEntities);
  }
}

async function mergeAnalysisEvidence({ sourceRows, evidenceRows, ragConfig, upstreamConfig, existingQueries = [] }) {
  const runtime = resolveAgenticAnalysisRuntime(ragConfig, upstreamConfig);
  const sourceResults = (Array.isArray(evidenceRows) ? evidenceRows : [])
    .map((row) => ({
      source_uri: String(row?.source_uri || ''),
      analysis_summary: String(row?.summary || '').trim(),
      analysis_tags: normalizeValues(row?.tags, 8),
      analysis_topics: runtime.enableTopics ? normalizeValues(row?.topics, 6) : [],
      analysis_entities: runtime.enableEntities ? normalizeValues(row?.entities, 10) : [],
      confidence: Math.max(0, Math.min(1, Number(row?.confidence || 0.6) || 0.6)),
      citations: normalizeValues(row?.citations, 8)
    }))
    .filter((row) => row.source_uri)
    .sort((a, b) => Number(b.confidence || 0) - Number(a.confidence || 0));

  const topTags = topCounts(sourceResults, 'analysis_tags', 12);
  const topTopics = runtime.enableTopics ? topCounts(sourceResults, 'analysis_topics', 10) : [];
  const topEntities = runtime.enableEntities ? topCounts(sourceResults, 'analysis_entities', 12) : [];
  const duplicates = runtime.enableDedup ? buildDuplicateClusters(sourceResults) : [];
  const globalSummary = await buildGlobalSummary(sourceResults, topTopics, topEntities, runtime);

  const followup_queries = [];
  const existing = new Set((Array.isArray(existingQueries) ? existingQueries : []).map((value) => String(value || '').trim()).filter(Boolean));
  if (sourceResults.length < Math.min(3, Array.isArray(sourceRows) ? sourceRows.length : 0)) {
    const query = '문서 KB 전체 핵심 주제와 요약';
    if (!existing.has(query)) followup_queries.push(query);
  }
  if (runtime.enableDedup && !duplicates.length && sourceResults.length >= 4) {
    const query = '중복되거나 매우 유사한 문서';
    if (!existing.has(query)) followup_queries.push(query);
  }

  return {
    source_results: sourceResults,
    summary: {
      global_summary: globalSummary,
      top_tags: topTags,
      top_topics: topTopics,
      top_entities: topEntities
    },
    duplicates,
    followup_queries: followup_queries.slice(0, Number(runtime.maxFollowups || 0)),
    stats: {
      source_count: Array.isArray(sourceRows) ? sourceRows.length : 0,
      analyzed_sources: sourceResults.length,
      duplicate_clusters: duplicates.length
    }
  };
}

module.exports = {
  mergeAnalysisEvidence
};
