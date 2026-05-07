const { tokenizeForSearch, compactWhitespace, unique } = require('./textNormalization');
const { resolveAgenticAnalysisRuntime } = require('./ragOptions');
const { canUseModelRuntime, modelJsonChat } = require('./analysisModel');

function clipText(text, maxChars = 1200) {
  const value = compactWhitespace(text);
  if (!value) return '';
  if (value.length <= maxChars) return value;
  return `${value.slice(0, Math.max(0, maxChars - 3))}...`;
}

function splitSentences(text) {
  return String(text || '')
    .split(/[\n\r]+|(?<=[.!?。！？])\s+/)
    .map((line) => compactWhitespace(line))
    .filter(Boolean);
}

function deriveTopTerms(text, maxItems = 6) {
  return tokenizeForSearch(text, {
    maxTokens: maxItems * 3,
    includeIdentifierParts: false,
    dropStopwords: true
  })
    .filter((token) => token.length >= 2)
    .slice(0, maxItems);
}

function deriveEntities(text, maxItems = 8) {
  const matches = String(text || '').match(/[A-Za-z][A-Za-z0-9_./:-]{2,}|\/[A-Za-z0-9_./-]+/g) || [];
  return unique(matches.map((value) => String(value || '').trim())).slice(0, maxItems);
}

function normalizeExtraction(raw, fallback) {
  const safeFacts = Array.isArray(raw?.facts)
    ? raw.facts
        .map((row) => ({
          claim: String(row?.claim || '').trim(),
          citations: unique(Array.isArray(row?.citations) ? row.citations : []),
          confidence: Math.max(0, Math.min(1, Number(row?.confidence || fallback.confidence || 0.6) || 0.6))
        }))
        .filter((row) => row.claim)
        .slice(0, 8)
    : fallback.facts;

  return {
    summary: clipText(String(raw?.summary || fallback.summary || ''), 480),
    facts: safeFacts.length ? safeFacts : fallback.facts,
    tags: unique((Array.isArray(raw?.tags) ? raw.tags : fallback.tags).map((value) => String(value || '').trim())).slice(0, 8),
    topics: unique((Array.isArray(raw?.topics) ? raw.topics : fallback.topics).map((value) => String(value || '').trim())).slice(0, 6),
    entities: unique((Array.isArray(raw?.entities) ? raw.entities : fallback.entities).map((value) => String(value || '').trim())).slice(0, 10),
    followups: unique((Array.isArray(raw?.followups) ? raw.followups : fallback.followups).map((value) => String(value || '').trim()))
      .filter(Boolean)
      .slice(0, 4),
    confidence: Math.max(0, Math.min(1, Number(raw?.confidence || fallback.confidence || 0.6) || 0.6))
  };
}

function buildSourceReadContext(sourceRow, sourceGroup, maxChars = 6000) {
  const blocks = [
    `Title: ${String(sourceRow?.title || sourceGroup?.title || '').trim() || '-'}`,
    `Source URI: ${String(sourceRow?.source_uri || sourceGroup?.source_uri || '').trim() || '-'}`,
    `Source Type: ${String(sourceRow?.source_type || sourceGroup?.source_type || '').trim() || '-'}`,
    Array.isArray(sourceRow?.tags) && sourceRow.tags.length ? `Existing Tags: ${sourceRow.tags.join(', ')}` : '',
    String(sourceRow?.preview_text || '').trim() ? `Preview:\n${clipText(sourceRow.preview_text, 1200)}` : '',
    String(sourceRow?.content || '').trim() ? `Source Content:\n${clipText(sourceRow.content, 2600)}` : '',
    Array.isArray(sourceGroup?.representative_excerpts) && sourceGroup.representative_excerpts.length
      ? `Retrieved Excerpts:\n${sourceGroup.representative_excerpts.map((item, index) => `- [${index + 1}] ${clipText(item, 500)}`).join('\n')}`
      : '',
    Array.isArray(sourceGroup?.query_hits) && sourceGroup.query_hits.length
      ? `Matched Queries:\n${sourceGroup.query_hits.map((item) => `- ${item.text} (${item.purpose || 'analysis'})`).join('\n')}`
      : ''
  ].filter(Boolean);

  return clipText(blocks.join('\n\n'), maxChars);
}

function buildHeuristicFallback(sourceRow, sourceGroup) {
  const sourceText = [
    sourceRow?.title,
    sourceRow?.preview_text,
    sourceRow?.content,
    ...(Array.isArray(sourceGroup?.representative_excerpts) ? sourceGroup.representative_excerpts : [])
  ].join('\n');
  const sentences = splitSentences(sourceText);
  const summary =
    clipText(sentences.slice(0, 2).join(' '), 420) ||
    clipText(sourceRow?.preview_text || sourceGroup?.representative_excerpts?.[0] || sourceRow?.title || '', 420);
  const citations = unique([
    ...(Array.isArray(sourceGroup?.matched_chunk_ids) ? sourceGroup.matched_chunk_ids : []),
    String(sourceRow?.source_uri || sourceGroup?.source_uri || '').trim()
  ]).filter(Boolean);
  const tags = unique([...(Array.isArray(sourceRow?.tags) ? sourceRow.tags : []), ...deriveTopTerms(sourceText, 8)]).slice(0, 8);
  const topics = unique([...deriveTopTerms(`${sourceRow?.title || ''}\n${summary}`, 5), ...tags]).slice(0, 5);
  const entities = deriveEntities(sourceText, 8);
  const facts = sentences.slice(0, 3).map((sentence) => ({
    claim: clipText(sentence, 220),
    citations: citations.slice(0, 4),
    confidence: 0.68
  }));
  const confidence = Math.max(0.45, Math.min(0.95, 0.45 + Math.min(Number(sourceGroup?.aggregate_score || 0), 1.4) / 3));
  return {
    summary,
    facts: facts.length ? facts : [{ claim: summary || String(sourceRow?.title || sourceGroup?.source_uri || ''), citations, confidence }],
    tags,
    topics,
    entities,
    followups: [],
    confidence
  };
}

async function readSourceGroup({
  sourceRow,
  sourceGroup,
  ragConfig,
  upstreamConfig
}) {
  const runtime = resolveAgenticAnalysisRuntime(ragConfig, upstreamConfig);
  const fallback = buildHeuristicFallback(sourceRow, sourceGroup);

  let extraction = fallback;
  if (canUseModelRuntime(runtime)) {
    const context = buildSourceReadContext(sourceRow, sourceGroup);
    const userPrompt = [
      'Return strict JSON only.',
      'Analyze one document source for knowledge organization.',
      'Keep outputs concise and retrieval-oriented.',
      'JSON schema:',
      '{"summary":"...","facts":[{"claim":"...","citations":["..."],"confidence":0.0}],"tags":["..."],"topics":["..."],"entities":["..."],"followups":["..."],"confidence":0.0}',
      `Context:\n${context}`
    ].join('\n');
    try {
      const raw = await modelJsonChat({
        runtime,
        timeoutCode: 'agentic_analysis_read_timeout',
        systemPrompt:
          'You extract concise, source-grounded summaries, tags, topics, entities, and factual claims. Return JSON only.',
        userPrompt
      });
      extraction = normalizeExtraction(raw, fallback);
    } catch {
      extraction = fallback;
    }
  }

  return {
    source_id: `doc:${String(sourceGroup?.source_uri || sourceRow?.source_uri || '')}`,
    source_uri: String(sourceGroup?.source_uri || sourceRow?.source_uri || ''),
    source_title: String(sourceRow?.title || sourceGroup?.title || ''),
    source_type: String(sourceRow?.source_type || sourceGroup?.source_type || ''),
    subquery_ids: unique((Array.isArray(sourceGroup?.query_hits) ? sourceGroup.query_hits : []).map((row) => row.subquery_id)).filter(Boolean),
    summary: extraction.summary,
    facts: extraction.facts,
    tags: extraction.tags,
    topics: extraction.topics,
    entities: extraction.entities,
    followups: extraction.followups,
    confidence: extraction.confidence,
    citations: unique([
      ...(Array.isArray(sourceGroup?.matched_chunk_ids) ? sourceGroup.matched_chunk_ids : []),
      String(sourceGroup?.source_uri || '').trim()
    ]).filter(Boolean),
    representative_excerpts: unique(sourceGroup?.representative_excerpts || []).slice(0, 6)
  };
}

module.exports = {
  buildSourceReadContext,
  readSourceGroup
};
