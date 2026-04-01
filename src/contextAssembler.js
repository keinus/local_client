function clipByChars(text, maxChars) {
  if (typeof text !== 'string') return '';
  if (text.length <= maxChars) return text;
  return text.slice(0, Math.max(0, maxChars));
}

const DEFAULT_RELEVANCE = Object.freeze({
  docMinScore: 0.012,
  docRelativeMin: 0.65,
  codeMinScore: 0.01,
  codeRelativeMin: 0.6
});

function normalizeDocHit(hit) {
  return {
    source_uri: String(hit.source_uri || ''),
    title: String(hit.title || ''),
    section_path: String(hit.section_path || ''),
    excerpt: String(hit.excerpt || ''),
    text: String(hit.text || ''),
    score: Number(hit.score || 0)
  };
}

function normalizeCodeHit(hit) {
  return {
    path: String(hit.path || ''),
    start_line: Number(hit.start_line || 1),
    end_line: Number(hit.end_line || 1),
    language: String(hit.language || 'text'),
    snippet: String(hit.snippet || ''),
    score: Number(hit.score || 0)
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

function fitHitsByBudget(items, field, maxChars) {
  const kept = [];
  let used = 0;
  for (const item of items) {
    const text = String(item[field] || '');
    if (!text) continue;
    const remain = maxChars - used;
    if (remain <= 0) break;
    const clipped = clipByChars(text, remain);
    kept.push({ ...item, [field]: clipped });
    used += clipped.length;
  }
  return kept;
}

function renderDocs(docHits) {
  if (docHits.length === 0) return '(empty)';
  return docHits
    .map((d, idx) => {
      const meta = [`source=${d.source_uri}`, `title=${d.title}`];
      if (d.section_path) meta.push(`section=${d.section_path}`);
      const parts = [`[D${idx + 1}] ${meta.join(' ')}`];
      if (d.excerpt) parts.push(`excerpt=${d.excerpt}`);
      parts.push(d.text);
      return parts.join('\n');
    })
    .join('\n\n');
}

function renderCode(codeHits) {
  if (codeHits.length === 0) return '(empty)';
  return codeHits
    .map(
      (c, idx) =>
        `[C${idx + 1}] file=${c.path}:${c.start_line}-${c.end_line}\n\`\`\`${c.language}\n${c.snippet}\n\`\`\``
    )
    .join('\n\n');
}

function sortDocHits(docHits) {
  return (Array.isArray(docHits) ? docHits : [])
    .map(normalizeDocHit)
    .sort(
      (a, c) =>
        c.score - a.score || a.source_uri.localeCompare(c.source_uri) || a.title.localeCompare(c.title) || a.text.localeCompare(c.text)
    );
}

function sortCodeHits(codeHits) {
  return (Array.isArray(codeHits) ? codeHits : [])
    .map(normalizeCodeHit)
    .sort(
      (a, c) =>
        c.score - a.score ||
        a.path.localeCompare(c.path) ||
        a.start_line - c.start_line ||
        a.end_line - c.end_line ||
        a.snippet.localeCompare(c.snippet)
    );
}

function filterHitsByScore(sortedHits, field, absoluteMinScore, relativeMinScore) {
  const populated = sortedHits.filter((item) => String(item[field] || '').trim());
  if (populated.length === 0) return [];

  const topScore = populated.reduce((max, item) => Math.max(max, Number(item.score || 0)), 0);
  const cutoff = topScore > 0 ? Math.max(absoluteMinScore, topScore * relativeMinScore) : absoluteMinScore;

  return populated.filter((item) => Number(item.score || 0) >= cutoff);
}

function selectContextHits({ docHits, codeHits, relevance }) {
  const r = normalizeRelevance(relevance);
  const docs = filterHitsByScore(sortDocHits(docHits), 'text', r.docMinScore, r.docRelativeMin);
  const codes = filterHitsByScore(sortCodeHits(codeHits), 'snippet', r.codeMinScore, r.codeRelativeMin);
  return {
    docHits: docs,
    codeHits: codes
  };
}

function buildContextMessage({ docHits, codeHits, budgets, relevance }) {
  const b = normalizeBudgets(budgets);
  const selected = selectContextHits({ docHits, codeHits, relevance });
  const docs = fitHitsByBudget(selected.docHits, 'text', b.contextDocsMaxChars);
  const codes = fitHitsByBudget(selected.codeHits, 'snippet', b.contextCodeMaxChars);

  if (docs.length === 0 && codes.length === 0) {
    return null;
  }

  let content = [
    'You are an assistant. Use the provided context to answer.',
    '',
    '[CONTEXT_DOCS]',
    renderDocs(docs),
    '',
    '[CONTEXT_CODE]',
    renderCode(codes)
  ].join('\n');

  if (content.length > b.contextMaxCharsTotal) {
    content = content.slice(0, b.contextMaxCharsTotal);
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
