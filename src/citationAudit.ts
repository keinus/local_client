function normalizeCitationId(value) {
  const match = String(value || '').trim().match(/^D(\d+)$/i);
  return match ? `D${Number(match[1])}` : '';
}

function unique(values) {
  return [...new Set((Array.isArray(values) ? values : []).map((value) => String(value || '').trim()).filter(Boolean))];
}

function extractBracketCitationIds(text) {
  const out = [];
  const re = /[\[【]([^\]】]{1,120})[\]】]/g;
  let match;
  while ((match = re.exec(String(text || '')))) {
    const inner = String(match[1] || '');
    for (const idMatch of inner.matchAll(/\bD\d{1,4}\b/gi)) {
      const id = normalizeCitationId(idMatch[0]);
      if (id) out.push(id);
    }
  }
  return unique(out);
}

function citationIdsFromCitations(citations) {
  return (Array.isArray(citations) ? citations : [])
    .map((row, index) => normalizeCitationId(row?.citationId || row?.citation_id || `D${index + 1}`))
    .filter(Boolean);
}

function citationIdsFromRagTrace(trace) {
  const rows = Array.isArray(trace?.included_hits) ? trace.included_hits : [];
  return rows
    .map((row, index) => normalizeCitationId(row?.citation_id || `D${index + 1}`))
    .filter(Boolean);
}

function stripCodeBlocks(markdown) {
  return String(markdown || '').replace(/```[\s\S]*?```/g, '');
}

function stripMarkdownNoise(line) {
  return String(line || '')
    .replace(/^#{1,6}\s+/, '')
    .replace(/^>\s?/, '')
    .replace(/^[-*+]\s+/, '')
    .replace(/^\d+[.)]\s+/, '')
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, '$2')
    .replace(/\[[^\]]+\]\([^)]+\)/g, '')
    .trim();
}

function sentenceFragments(markdown) {
  const text = stripCodeBlocks(markdown)
    .split(/\r?\n/)
    .map(stripMarkdownNoise)
    .filter(Boolean)
    .join('\n');
  const rows = [];
  for (const block of text.split(/\n+/)) {
    const parts = String(block || '').split(/(?<=[.!?。！？])\s+|(?<=다\.)\s+/);
    for (const part of parts) {
      const clean = part.trim();
      if (clean) rows.push(clean);
    }
  }
  return rows;
}

function isLikelyFactualSentence(sentence) {
  const text = String(sentence || '').trim();
  if (text.length < 28) return false;
  if (text.endsWith('?')) return false;
  if (/^(question|answer|citations?|sources?)[:：]?$/i.test(text)) return false;
  if (/^unsupported\s*\/\s*needs source/i.test(text)) return false;
  if (/\b(D\d{1,4})\b/.test(text)) return true;
  if (/[0-9]/.test(text)) return true;
  if (/\b(API|HTTP|RAG|LLM|BM25|SQLite|LanceDB|Wiki|OpenAI|STIX|MITRE)\b/.test(text)) return true;
  if (/[가-힣]/.test(text) && text.length >= 36) return true;
  return text.length >= 48;
}

function splitLikelyFactualSentences(markdown) {
  return sentenceFragments(markdown).filter(isLikelyFactualSentence);
}

function availableCitationIds(options: any = {}) {
  const explicit = citationIdsFromCitations(options.citations);
  if (explicit.length) return unique(explicit);
  return unique(citationIdsFromRagTrace(options.ragTrace));
}

function timingValue(timings, keys) {
  if (!timings || typeof timings !== 'object') return null;
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(timings, key)) continue;
    const value = Number(timings[key]);
    if (Number.isFinite(value) && value >= 0) return value;
  }
  return null;
}

function ragSearchTimingSummary(options: any = {}) {
  const traceTimings = options.ragTrace?.timings && typeof options.ragTrace.timings === 'object'
    ? options.ragTrace.timings
    : {};
  const directTimings = options.ragTimings && typeof options.ragTimings === 'object'
    ? options.ragTimings
    : {};
  const timings = { ...traceTimings, ...directTimings };
  const out: any = {};
  const bm25Ms = timingValue(timings, ['search_bm25_ms', 'bm25_total_ms', 'search_fts_ms', 'fts_ms']);
  const annMs = timingValue(timings, ['search_ann_ms', 'ann_ms', 'search_semantic_ms', 'semantic_ms']);
  const ngramMs = timingValue(timings, ['search_ngram_ms', 'ngram_ms', 'search_trigram_ms', 'trigram_ms']);
  const graphMs = timingValue(timings, ['search_graph_ms', 'graph_ms']);
  const rrfMs = timingValue(timings, ['search_final_rrf_ms', 'final_rrf_ms', 'search_ranking_ms', 'ranking_ms']);
  const fetchMs = timingValue(timings, ['search_fetch_ms', 'fetch_ms']);
  if (bm25Ms !== null) out.bm25Ms = bm25Ms;
  if (annMs !== null) out.annMs = annMs;
  if (ngramMs !== null) out.ngramMs = ngramMs;
  if (graphMs !== null) out.graphMs = graphMs;
  if (rrfMs !== null) out.rrfMs = rrfMs;
  if (fetchMs !== null) out.fetchMs = fetchMs;
  return Object.keys(out).length ? out : null;
}

function auditCitations(answerMarkdown, options: any = {}) {
  const answer = String(answerMarkdown || '');
  const availableIds = availableCitationIds(options);
  const usedIds = extractBracketCitationIds(answer);
  const availableSet = new Set(availableIds);
  const supportedUsedIds = usedIds.filter((id) => availableSet.has(id));
  const unsupportedIds = usedIds.filter((id) => !availableSet.has(id));
  const factualSentences = splitLikelyFactualSentences(answer);
  const allUncitedFactualSentences = factualSentences
    .filter((sentence) => !extractBracketCitationIds(sentence).length);
  const uncitedFactualSentences = allUncitedFactualSentences.slice(0, 20);
  const missingCitationCount = allUncitedFactualSentences.length;
  const factualSentenceCount = factualSentences.length;
  const citedFactualSentenceCount = Math.max(0, factualSentenceCount - missingCitationCount);
  const citationCoverage = factualSentenceCount > 0 ? citedFactualSentenceCount / factualSentenceCount : 1;
  const enabled = availableIds.length > 0 || usedIds.length > 0;
  const searchTimings = ragSearchTimingSummary(options);

  return {
    enabled,
    ok: unsupportedIds.length === 0 && missingCitationCount === 0,
    availableCitationIds: availableIds,
    usedCitationIds: usedIds,
    supportedCitationIds: unique(supportedUsedIds),
    unsupportedCitationIds: unique(unsupportedIds),
    factualSentenceCount,
    citedFactualSentenceCount,
    uncitedFactualSentences,
    missingCitationCount,
    citationCoverage,
    ragSearchTimings: searchTimings,
    warningCount: unsupportedIds.length + missingCitationCount
  };
}

module.exports = {
  auditCitations,
  extractBracketCitationIds,
  splitLikelyFactualSentences,
  normalizeCitationId,
  ragSearchTimingSummary
};
