const { normalizeRagSettings } = require('./ragOptions');

function clipByChars(text, maxChars) {
  if (typeof text !== 'string') return '';
  if (text.length <= maxChars) return text;
  return text.slice(0, Math.max(0, maxChars));
}

const DEFAULT_RELEVANCE = Object.freeze({
  docMinScore: 0.012,
  docRelativeMin: 0.45,
  codeMinScore: 0.01,
  codeRelativeMin: 0.45
});

function finalScore(hit) {
  return Number(hit.rerank_score ?? hit.score ?? 0);
}

function normalizeDocHit(hit) {
  return {
    kind: 'doc',
    source_uri: String(hit.source_uri || ''),
    title: String(hit.title || ''),
    section_path: String(hit.section_path || ''),
    excerpt: String(hit.excerpt || ''),
    text: String(hit.text || hit.retrieval_text || ''),
    raw_body_text: String(hit.raw_body_text || ''),
    score: Number(hit.score || 0),
    rerank_score: hit.rerank_score == null ? null : Number(hit.rerank_score),
    dense_rank: hit.dense_rank == null ? null : Number(hit.dense_rank),
    sparse_rank: hit.sparse_rank == null ? null : Number(hit.sparse_rank),
    retrieval_rationale: String(hit.retrieval_rationale || ''),
    source_diversity_group: String(hit.source_diversity_group || hit.source_uri || hit.title || ''),
    start_line: Number(hit.start_line || 0),
    end_line: Number(hit.end_line || 0)
  };
}

function normalizeCodeHit(hit) {
  return {
    kind: 'code',
    path: String(hit.path || ''),
    repo_rel_path: String(hit.repo_rel_path || ''),
    start_line: Number(hit.start_line || 1),
    end_line: Number(hit.end_line || 1),
    language: String(hit.language || 'text'),
    snippet: String(hit.snippet || ''),
    text: String(hit.snippet || ''),
    raw_body_text: String(hit.raw_body_text || hit.snippet || ''),
    retrieval_text: String(hit.retrieval_text || hit.snippet || ''),
    file_summary: String(hit.file_summary || ''),
    symbols: String(hit.symbols || ''),
    score: Number(hit.score || 0),
    rerank_score: hit.rerank_score == null ? null : Number(hit.rerank_score),
    dense_rank: hit.dense_rank == null ? null : Number(hit.dense_rank),
    sparse_rank: hit.sparse_rank == null ? null : Number(hit.sparse_rank),
    retrieval_rationale: String(hit.retrieval_rationale || ''),
    source_diversity_group: String(hit.source_diversity_group || hit.repo_rel_path || hit.path || '')
  };
}

function safePositiveInt(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.floor(n);
}

function safeNonNegativeNumber(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return n;
}

function safeRatio(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 1) return fallback;
  return n;
}

function normalizeBudgets(raw = {}) {
  const contextMaxCharsTotal = safePositiveInt(raw.contextMaxCharsTotal, 24000);
  const contextDocsMaxChars = safePositiveInt(raw.contextDocsMaxChars, 14000);
  const contextCodeMaxChars = safePositiveInt(raw.contextCodeMaxChars, 10000);
  return {
    contextMaxCharsTotal,
    contextDocsMaxChars: Math.min(contextDocsMaxChars, contextMaxCharsTotal),
    contextCodeMaxChars: Math.min(contextCodeMaxChars, contextMaxCharsTotal)
  };
}

function normalizeRelevance(raw = {}) {
  return {
    docMinScore: safeNonNegativeNumber(raw.docMinScore, DEFAULT_RELEVANCE.docMinScore),
    docRelativeMin: safeRatio(raw.docRelativeMin, DEFAULT_RELEVANCE.docRelativeMin),
    codeMinScore: safeNonNegativeNumber(raw.codeMinScore, DEFAULT_RELEVANCE.codeMinScore),
    codeRelativeMin: safeRatio(raw.codeRelativeMin, DEFAULT_RELEVANCE.codeRelativeMin)
  };
}

function filterHitsByScore(sortedHits, absoluteMinScore, relativeMinScore) {
  const populated = sortedHits.filter((item) => String(item.text || item.snippet || '').trim());
  if (populated.length === 0) return [];
  const topScore = populated.reduce((max, item) => Math.max(max, finalScore(item)), 0);
  const cutoff = topScore > 0 ? Math.max(absoluteMinScore, topScore * relativeMinScore) : absoluteMinScore;
  return populated.filter((item) => finalScore(item) >= cutoff);
}

function orderByRelevance(items) {
  return [...items].sort((a, b) => finalScore(b) - finalScore(a));
}

function selectContextHits({ docHits, codeHits, relevance, ragConfig }) {
  const r = normalizeRelevance(relevance);
  const docs = filterHitsByScore(orderByRelevance((Array.isArray(docHits) ? docHits : []).map(normalizeDocHit)), r.docMinScore, r.docRelativeMin);
  const codes = filterHitsByScore(orderByRelevance((Array.isArray(codeHits) ? codeHits : []).map(normalizeCodeHit)), r.codeMinScore, r.codeRelativeMin);
  const cfg = normalizeRagSettings(ragConfig || {});
  const combined = orderByRelevance([...docs, ...codes]);
  const diversityCounts = new Map();
  const selected = [];

  for (const item of combined) {
    const key = String(item.source_diversity_group || '');
    const count = Number(diversityCounts.get(key) || 0);
    if (count >= cfg.sourceDiversityCap) continue;
    selected.push(item);
    diversityCounts.set(key, count + 1);
    if (selected.length >= cfg.finalContextChunkCount) break;
  }

  const finalOrdered = cfg.reversePacking ? [...selected].reverse() : selected;
  return {
    docHits: finalOrdered.filter((item) => item.kind === 'doc'),
    codeHits: finalOrdered.filter((item) => item.kind === 'code'),
    orderedHits: finalOrdered
  };
}

function applyBudgets(orderedHits, budgets) {
  const b = normalizeBudgets(budgets);
  const out = [];
  let totalUsed = 0;
  let docUsed = 0;
  let codeUsed = 0;

  for (const item of orderedHits) {
    const textField = item.kind === 'doc' ? 'text' : 'snippet';
    const body = String(item[textField] || item.text || '');
    if (!body) continue;

    const totalRemain = b.contextMaxCharsTotal - totalUsed;
    if (totalRemain <= 0) break;
    const typeRemain = item.kind === 'doc' ? b.contextDocsMaxChars - docUsed : b.contextCodeMaxChars - codeUsed;
    if (typeRemain <= 0) continue;

    const clipped = clipByChars(body, Math.min(totalRemain, typeRemain));
    if (!clipped.trim()) continue;
    const next = { ...item, [textField]: clipped, text: item.kind === 'doc' ? clipped : item.text };
    out.push(next);
    totalUsed += clipped.length;
    if (item.kind === 'doc') docUsed += clipped.length;
    else codeUsed += clipped.length;
  }

  return out;
}

function renderHit(item, index, counters) {
  if (item.kind === 'doc') {
    counters.doc += 1;
    const ref = `[D${counters.doc}]`;
    const meta = [
      `source=${item.source_uri}`,
      `title=${item.title || '-'}`,
      item.section_path ? `section=${item.section_path}` : '',
      item.start_line && item.end_line ? `lines=${item.start_line}-${item.end_line}` : '',
      item.retrieval_rationale ? `why=${item.retrieval_rationale}` : ''
    ].filter(Boolean);
    return `${ref} ${meta.join(' ')}\n${item.text}`;
  }

  counters.code += 1;
  const ref = `[C${counters.code}]`;
  const meta = [
    `file=${item.path}:${item.start_line}-${item.end_line}`,
    item.repo_rel_path ? `repo_path=${item.repo_rel_path}` : '',
    item.symbols ? `symbols=${clipByChars(item.symbols, 120)}` : '',
    item.retrieval_rationale ? `why=${item.retrieval_rationale}` : ''
  ].filter(Boolean);
  return `${ref} ${meta.join(' ')}\n\`\`\`${item.language}\n${item.snippet}\n\`\`\``;
}

function buildContextMessage({ docHits, codeHits, budgets, relevance, ragConfig }) {
  const selected = selectContextHits({ docHits, codeHits, relevance, ragConfig });
  const packed = applyBudgets(selected.orderedHits, budgets);

  if (packed.length === 0) {
    return null;
  }

  const counters = { doc: 0, code: 0 };
  let content = [
    'You are an assistant. Use the provided context to answer.',
    'Cite the bracketed ids when you rely on a specific source.',
    '',
    '[CONTEXT]',
    packed.map((item, index) => renderHit(item, index, counters)).join('\n\n')
  ].join('\n');

  const budget = normalizeBudgets(budgets);
  if (content.length > budget.contextMaxCharsTotal) {
    content = content.slice(0, budget.contextMaxCharsTotal);
  }

  return { role: 'system', content };
}

function injectAfterFirstSystem(messages, contextMessage) {
  const baseMessages = Array.isArray(messages) ? messages : [];
  if (!contextMessage) {
    return [...baseMessages];
  }

  const firstSystemIdx = baseMessages.findIndex((m) => m.role === 'system');
  if (firstSystemIdx >= 0) {
    return [
      ...baseMessages.slice(0, firstSystemIdx + 1),
      contextMessage,
      ...baseMessages.slice(firstSystemIdx + 1)
    ];
  }
  return [contextMessage, ...baseMessages];
}

module.exports = {
  buildContextMessage,
  injectAfterFirstSystem,
  selectContextHits
};
