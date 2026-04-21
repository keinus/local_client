const { normalizeRagSettings } = require('./ragOptions');
const { buildCenteredExcerpt, findBestMatchOffsets, compactWhitespace, buildSearchFingerprint } = require('./textNormalization');

function clipByChars(text, maxChars) {
  if (typeof text !== 'string') return '';
  if (text.length <= maxChars) return text;
  return text.slice(0, Math.max(0, maxChars));
}

function compactMultiline(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function contextIntroLines() {
  return [
    'You are an assistant. Use the provided context to answer.',
    'Cite the bracketed ids when you rely on a specific source.',
    '',
    '[CONTEXT]'
  ];
}

function renderDocSection(label, body, options = {}) {
  const normalizedBody = options.preserveLineBreaks ? compactMultiline(body) : compactWhitespace(body);
  if (!normalizedBody) return '';
  return label ? `${label}:\n${normalizedBody}` : normalizedBody;
}

function buildDocPackingSections(hit) {
  const matchedChildSource = compactWhitespace(hit.matched_child_text || hit.matched_child_excerpt || hit.text || hit.retrieval_text || '');
  const matchedChildExcerpt = compactWhitespace(hit.matched_child_excerpt || hit.matched_child_text || hit.text || hit.retrieval_text || '');
  const siblingBeforeText = compactWhitespace(hit.sibling_before_text || '');
  const siblingAfterText = compactWhitespace(hit.sibling_after_text || '');
  const parentSummary = compactWhitespace(hit.parent_summary || '');
  const sections = [];

  if (matchedChildExcerpt) {
    sections.push({
      kind: 'matched_child',
      label: 'Matched chunk',
      body: matchedChildExcerpt,
      source: matchedChildSource || matchedChildExcerpt,
      matchOffsets:
        hit.match_offsets ||
        findBestMatchOffsets(
          matchedChildSource || matchedChildExcerpt,
          buildSearchFingerprint(matchedChildSource || matchedChildExcerpt, { maxTokens: 24 })
        )
    });
  }
  if (siblingBeforeText) sections.push({ kind: 'sibling_before', label: 'Previous sibling', body: siblingBeforeText });
  if (siblingAfterText) sections.push({ kind: 'sibling_after', label: 'Next sibling', body: siblingAfterText });
  if (parentSummary) sections.push({ kind: 'parent_summary', label: 'Parent summary', body: parentSummary });
  if (sections.length > 0) return sections;

  const fallbackText = compactWhitespace(hit.text || hit.retrieval_text || '');
  if (!fallbackText) return [];
  return [
    {
      kind: 'fallback',
      label: '',
      body: fallbackText,
      source: fallbackText,
      matchOffsets:
        hit.match_offsets ||
        findBestMatchOffsets(fallbackText, buildSearchFingerprint(fallbackText, { maxTokens: 24 }))
    }
  ];
}

function clipDocSection(section, maxChars) {
  const prefix = section.label ? `${section.label}:\n` : '';
  const availableBodyChars = Math.max(0, maxChars - prefix.length);
  if (availableBodyChars <= 0) return '';

  let clippedBody = '';
  if (section.kind === 'matched_child' || section.kind === 'fallback') {
    clippedBody = buildCenteredExcerpt(section.source || section.body, section.matchOffsets, availableBodyChars);
  } else {
    clippedBody = clipByChars(section.body, availableBodyChars);
  }
  if (!clippedBody) return '';
  return `${prefix}${clippedBody}`;
}

function packDocHitForBudget(hit, maxChars) {
  const sections = buildDocPackingSections(hit);
  if (!sections.length || maxChars <= 0) return '';

  const blocks = [];
  for (const section of sections) {
    const fullBlock = renderDocSection(section.label, section.body, {
      preserveLineBreaks: section.preserveLineBreaks === true
    });
    if (!fullBlock) continue;

    const candidateFull = [...blocks, fullBlock].join('\n\n');
    if (candidateFull.length <= maxChars) {
      blocks.push(fullBlock);
      continue;
    }

    const usedChars = blocks.length ? `${blocks.join('\n\n')}\n\n`.length : 0;
    const remainingChars = Math.max(0, maxChars - usedChars);
    const clippedBlock = clipDocSection(section, remainingChars);
    if (clippedBlock) {
      const candidateClipped = [...blocks, clippedBlock].join('\n\n');
      if (candidateClipped.length <= maxChars) blocks.push(clippedBlock);
    }
    break;
  }

  return blocks.join('\n\n');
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
    matched_child_id: String(hit.matched_child_id || ''),
    matched_child_text: String(hit.matched_child_text || ''),
    matched_child_excerpt: String(hit.matched_child_excerpt || ''),
    sibling_before_text: String(hit.sibling_before_text || ''),
    sibling_after_text: String(hit.sibling_after_text || ''),
    parent_summary: String(hit.parent_summary || ''),
    match_offsets: hit.match_offsets || null,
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

function estimateDocHitOverhead(item) {
  const meta = [
    '[D1] ',
    `source=${item.source_uri || ''} `,
    `title=${item.title || '-'} `,
    item.section_path ? `section=${item.section_path} ` : '',
    item.matched_child_id ? `child=${item.matched_child_id} ` : '',
    item.start_line && item.end_line ? `lines=${item.start_line}-${item.end_line} ` : '',
    item.retrieval_rationale ? `why=${item.retrieval_rationale}` : ''
  ].join('');
  return meta.length + 4;
}

function estimateCodeHitOverhead(item) {
  const meta = [
    '[C1] ',
    `file=${item.path || ''}:${item.start_line || 1}-${item.end_line || 1} `,
    item.repo_rel_path ? `repo_path=${item.repo_rel_path} ` : '',
    item.symbols ? `symbols=${clipByChars(item.symbols, 120)}` : '',
    item.retrieval_rationale ? `why=${item.retrieval_rationale}` : ''
  ].join('');
  return meta.length + String(item.language || 'text').length + 12;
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

    const framingOverhead = item.kind === 'doc' ? estimateDocHitOverhead(item) : estimateCodeHitOverhead(item);
    const budget = Math.min(totalRemain, typeRemain) - framingOverhead;
    if (budget <= 0) continue;

    const clipped = item.kind === 'doc' ? packDocHitForBudget(item, budget) : clipByChars(body, budget);
    if (!clipped.trim()) continue;

    const next = { ...item, [textField]: clipped, text: item.kind === 'doc' ? clipped : item.text };
    out.push(next);
    totalUsed += clipped.length + framingOverhead;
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
      item.matched_child_id ? `child=${item.matched_child_id}` : '',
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

function renderContextContent(items) {
  const counters = { doc: 0, code: 0 };
  return [...contextIntroLines(), items.map((item, index) => renderHit(item, index, counters)).join('\n\n')].join('\n');
}

function fitRenderedContentToBudget(packed, budgets) {
  const totalBudget = normalizeBudgets(budgets).contextMaxCharsTotal;
  const working = packed.map((item) => ({ ...item }));
  let content = working.length ? renderContextContent(working) : '';

  while (working.length > 0 && content.length > totalBudget) {
    const lastIndex = working.length - 1;
    const last = working[lastIndex];
    const overflow = content.length - totalBudget;

    if (last.kind === 'doc') {
      const currentLength = String(last.text || '').length;
      const nextBudget = currentLength - overflow - 16;
      if (nextBudget >= 80) {
        const clipped = packDocHitForBudget(last, nextBudget);
        if (clipped && clipped.length < currentLength) {
          working[lastIndex] = { ...last, text: clipped };
        } else {
          working.pop();
        }
      } else {
        working.pop();
      }
    } else {
      const currentSnippet = String(last.snippet || '');
      const nextBudget = currentSnippet.length - overflow - 16;
      if (nextBudget >= 40) {
        working[lastIndex] = {
          ...last,
          snippet: clipByChars(String(last.raw_body_text || last.snippet || ''), nextBudget)
        };
      } else {
        working.pop();
      }
    }

    content = working.length ? renderContextContent(working) : '';
  }

  return {
    packed: working,
    content
  };
}

function buildContextMessage({ docHits, codeHits, budgets, relevance, ragConfig }) {
  const selected = selectContextHits({ docHits, codeHits, relevance, ragConfig });
  const normalizedBudgets = normalizeBudgets(budgets);
  const headerReserve = contextIntroLines().join('\n').length + 2;
  const packed = applyBudgets(selected.orderedHits, {
    ...normalizedBudgets,
    contextMaxCharsTotal: Math.max(0, normalizedBudgets.contextMaxCharsTotal - headerReserve)
  });

  if (packed.length === 0) {
    return null;
  }

  const fitted = fitRenderedContentToBudget(packed, budgets);
  if (fitted.packed.length === 0) return null;
  return { role: 'system', content: fitted.content };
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
