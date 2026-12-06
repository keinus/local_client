const { normalizeRagSettings } = require('./ragOptions');
const { buildCenteredExcerpt, findBestMatchOffsets, compactWhitespace, buildSearchFingerprint } = require('./textNormalization');
const { loadPrompt } = require('./promptResources');
const { estimateTextTokens } = require('./contextWindow/tokenEstimation');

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
  return loadPrompt('context/rag-intro.system.md').split('\n');
}

function renderDocSection(label, body, options: any = {}) {
  const normalizedBody = options.preserveLineBreaks ? compactMultiline(body) : compactWhitespace(body);
  if (!normalizedBody) return '';
  return label ? `${label}:\n${normalizedBody}` : normalizedBody;
}

function buildDocPackingSections(hit) {
  const preserveLineBreaks = hit.preserve_line_breaks === true || hit.preserveLineBreaks === true;
  const normalizeBody = (value) => preserveLineBreaks ? compactMultiline(value) : compactWhitespace(value);
  const contextUnit = String(hit.context_unit || hit.contextUnit || '').trim();
  if (contextUnit === 'document') {
    const documentBody = normalizeBody(hit.text || hit.retrieval_text || '');
    if (!documentBody) return [];
    return [
      {
        kind: 'document',
        label: 'Document body',
        body: documentBody,
        source: documentBody,
        preserveLineBreaks,
        matchOffsets:
          hit.match_offsets ||
          findBestMatchOffsets(documentBody, buildSearchFingerprint(documentBody, { maxTokens: 24 }))
      }
    ];
  }
  const matchedChildSource = normalizeBody(hit.matched_child_text || hit.matched_child_excerpt || hit.text || hit.retrieval_text || '');
  const matchedChildExcerpt = normalizeBody(hit.matched_child_excerpt || hit.matched_child_text || hit.text || hit.retrieval_text || '');
  const siblingBeforeText = normalizeBody(hit.sibling_before_text || '');
  const siblingAfterText = normalizeBody(hit.sibling_after_text || '');
  const parentSummary = normalizeBody(hit.parent_summary || '');
  const sections = [];

  if (matchedChildExcerpt) {
    sections.push({
      kind: 'matched_child',
      label: 'Matched chunk',
      body: matchedChildExcerpt,
      source: matchedChildSource || matchedChildExcerpt,
      preserveLineBreaks,
      matchOffsets:
        hit.match_offsets ||
        findBestMatchOffsets(
          matchedChildSource || matchedChildExcerpt,
          buildSearchFingerprint(matchedChildSource || matchedChildExcerpt, { maxTokens: 24 })
        )
    });
  }
  if (hit.retrieval_tier === 'graph_expand') return sections;
  if (siblingBeforeText) sections.push({ kind: 'sibling_before', label: 'Previous sibling', body: siblingBeforeText, preserveLineBreaks });
  if (siblingAfterText) sections.push({ kind: 'sibling_after', label: 'Next sibling', body: siblingAfterText, preserveLineBreaks });
  if (parentSummary) sections.push({ kind: 'parent_summary', label: 'Parent summary', body: parentSummary, preserveLineBreaks });
  if (sections.length > 0) return sections;

  const fallbackText = normalizeBody(hit.text || hit.retrieval_text || '');
  if (!fallbackText) return [];
  return [
    {
      kind: 'fallback',
      label: '',
      body: fallbackText,
      source: fallbackText,
      preserveLineBreaks,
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
  if (section.kind === 'matched_child' || section.kind === 'fallback' || section.kind === 'document') {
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
  docRelativeMin: 0.45
});

function finalScore(hit) {
  return Number(hit.score ?? 0);
}

function normalizeDocHit(hit) {
  return {
    kind: 'doc',
    source_uri: String(hit.source_uri || ''),
    wiki_doc_id: String(hit.wiki_doc_id || ''),
    wiki_revision: Number(hit.wiki_revision || 0),
    title: String(hit.title || ''),
    section_path: String(hit.section_path || ''),
    excerpt: String(hit.excerpt || ''),
    text: String(hit.text || hit.retrieval_text || ''),
    raw_body_text: String(hit.raw_body_text || ''),
    matched_chunks: Array.isArray(hit.matched_chunks) ? hit.matched_chunks : [],
    matched_child_id: String(hit.matched_child_id || ''),
    matched_child_text: String(hit.matched_child_text || ''),
    matched_child_excerpt: String(hit.matched_child_excerpt || ''),
    sibling_before_text: String(hit.sibling_before_text || ''),
    sibling_after_text: String(hit.sibling_after_text || ''),
    parent_summary: String(hit.parent_summary || ''),
    preserve_line_breaks: hit.preserve_line_breaks === true || hit.preserveLineBreaks === true,
    match_offsets: hit.match_offsets || null,
    score: Number(hit.score || 0),
    score_kind: String(hit.score_kind || ''),
    retrieval_order: Number(hit.retrieval_order || 0),
    retrieval_tier: String(hit.retrieval_tier || ''),
    dense_rank: hit.dense_rank == null ? null : Number(hit.dense_rank),
    sparse_rank: hit.sparse_rank == null ? null : Number(hit.sparse_rank),
    retrieval_rationale: String(hit.retrieval_rationale || ''),
    context_unit: String(hit.context_unit || hit.contextUnit || ''),
    source_type: String(hit.source_type || hit.sourceType || ''),
    mcp_server_id: String(hit.mcp_server_id || hit.mcpServerId || ''),
    mcp_server_title: String(hit.mcp_server_title || hit.mcpServerTitle || ''),
    mcp_tool_name: String(hit.mcp_tool_name || hit.mcpToolName || ''),
    context_compacted: hit.context_compacted === true || hit.compacted === true,
    compact_mode: String(hit.compact_mode || ''),
    compact_error: String(hit.compact_error || ''),
    start_line: Number(hit.start_line || 0),
    end_line: Number(hit.end_line || 0)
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

function normalizeBudgets(raw: any = {}) {
  const contextMaxCharsTotal = safePositiveInt(raw.contextMaxCharsTotal, 64000);
  const contextDocsMaxChars = safePositiveInt(raw.contextDocsMaxChars, 52000);
  return {
    contextMaxCharsTotal,
    contextDocsMaxChars: Math.min(contextDocsMaxChars, contextMaxCharsTotal)
  };
}

function normalizeRelevance(raw: any = {}) {
  return {
    docMinScore: safeNonNegativeNumber(raw.docMinScore, DEFAULT_RELEVANCE.docMinScore),
    docRelativeMin: safeRatio(raw.docRelativeMin, DEFAULT_RELEVANCE.docRelativeMin)
  };
}

function filterHitsByScore(sortedHits, absoluteMinScore, relativeMinScore) {
  const populated = sortedHits.filter((item) => String(item.text || '').trim());
  if (populated.length === 0) return [];
  // RRF expresses rank/channel agreement, not relevance confidence. Applying a
  // shared absolute/relative threshold drops strong single-channel evidence.
  const ordinal = item => ['rank_fusion', 'retrieval_order'].includes(item.score_kind);
  const scored = populated.filter((item) => !ordinal(item));
  const topScore = scored.reduce((max, item) => Math.max(max, finalScore(item)), 0);
  const cutoff = topScore > 0 ? Math.max(absoluteMinScore, topScore * relativeMinScore) : absoluteMinScore;
  return populated.filter((item) => ordinal(item)
    ? finalScore(item) > 0
    : finalScore(item) >= cutoff);
}

function orderByRelevance(items) {
  // Retrieval has already selected and ordered the union. Its ordinal score
  // must not be interpreted as relevance or compared with another engine.
  if (items.length && items.every(item => item.retrieval_order > 0)) {
    return [...items].sort((a, b) => a.retrieval_order - b.retrieval_order);
  }
  return [...items].sort((a, b) => finalScore(b) - finalScore(a));
}

function selectContextHits({ docHits, relevance, ragConfig, allowScoreBackfill = false }) {
  const r = normalizeRelevance(relevance);
  const normalized = orderByRelevance((Array.isArray(docHits) ? docHits : []).map(normalizeDocHit));
  const docs = filterHitsByScore(normalized, r.docMinScore, r.docRelativeMin);
  const cfg = normalizeRagSettings(ragConfig || {});
  const selected = [];
  const selectedKeys = new Set();
  const pushSelected = (item) => {
    if (!String(item.text || '').trim()) return false;
    const key = `${item.source_uri}\n${item.matched_child_id}\n${item.title}`;
    if (selectedKeys.has(key)) return false;
    selectedKeys.add(key);
    selected.push(item);
    return selected.length >= cfg.finalContextChunkCount;
  };

  for (const item of docs) {
    if (pushSelected(item)) break;
  }
  if (allowScoreBackfill && selected.length < cfg.finalContextChunkCount) {
    for (const item of normalized) {
      if (pushSelected(item)) break;
    }
  }

  return {
    docHits: selected,
    orderedHits: selected,
    filteredOutHits: normalized.filter((item) => !selectedKeys.has(`${item.source_uri}\n${item.matched_child_id}\n${item.title}`))
      .map((item) => ({ ...item, omission_reason: !item.text.trim() ? 'empty_text'
        : docs.includes(item) ? 'context_count_limit' : 'relevance_threshold' })),
    finalContextChunkCount: cfg.finalContextChunkCount
  };
}

function estimateDocHitOverhead(item) {
  const meta = [
    '[D1] ',
    `source=${item.source_uri || ''} `,
    `title=${item.title || '-'} `,
    item.section_path ? `section=${item.section_path} ` : '',
    item.matched_child_id ? `child=${item.matched_child_id} ` : '',
    item.context_unit ? `unit=${item.context_unit} ` : '',
    item.source_type ? `provider=${item.source_type} ` : '',
    item.mcp_server_id ? `mcp_server=${item.mcp_server_id} ` : '',
    item.mcp_tool_name ? `mcp_tool=${item.mcp_tool_name} ` : '',
    item.start_line && item.end_line ? `lines=${item.start_line}-${item.end_line} ` : '',
    item.context_pack_mode ? `pack=${item.context_pack_mode} ` : '',
    item.retrieval_rationale ? `why=${item.retrieval_rationale}` : ''
  ].join('');
  return meta.length + 4;
}

function packedBodyMode(item, originalBody, packedBody) {
  if (item.context_compacted === true || item.compacted === true) return 'compacted';
  if (item.graph_budget_clipped) return 'clipped';
  return packedBody.length < originalBody.length ? 'clipped' : 'full';
}

function applyBudgets(orderedHits, budgets, options: any = {}) {
  const b = normalizeBudgets(budgets);
  const out = [];
  const omitted = [];
  let totalUsed = 0;
  let docUsed = 0;
  const minPackedChars = Math.max(80, Number(options.minPackedChars || 240) || 240);

  for (let index = 0; index < orderedHits.length; index += 1) {
    const item = orderedHits[index];
    const body = String(item.text || '');
    if (!body) continue;

    const totalRemain = b.contextMaxCharsTotal - totalUsed;
    if (totalRemain <= 0) {
      omitted.push(
        ...orderedHits.slice(index).map((row) => ({
          ...row,
          omission_reason: 'context_total_budget_exhausted',
          remaining_chars: 0
        }))
      );
      break;
    }
    const typeRemain = b.contextDocsMaxChars - docUsed;
    if (typeRemain <= 0) {
      omitted.push({ ...item, omission_reason: 'context_docs_budget_exhausted', remaining_chars: 0 });
      continue;
    }

    const framingOverhead = estimateDocHitOverhead(item);
    const budget = Math.min(totalRemain, typeRemain) - framingOverhead;
    const normalizedBody = item.preserve_line_breaks === true
      ? compactMultiline(body)
      : compactWhitespace(body);
    const itemMinPackedChars = Math.min(minPackedChars, normalizedBody.length);
    if (budget < itemMinPackedChars) {
      omitted.push({ ...item, omission_reason: 'context_budget_exhausted', remaining_chars: Math.max(0, budget) });
      continue;
    }

    const clipped = packDocHitForBudget(item, budget);
    if (!clipped.trim() || clipped.trim().length < itemMinPackedChars) {
      omitted.push({ ...item, omission_reason: 'context_budget_too_small', remaining_chars: Math.max(0, budget) });
      continue;
    }

    out.push({
      ...item,
      text: clipped,
      context_pack_mode: packedBodyMode(item, body, clipped),
      context_original_chars: body.length,
      context_packed_chars: clipped.length
    });
    totalUsed += clipped.length + framingOverhead;
    docUsed += clipped.length;
  }

  return {
    packed: out,
    omitted,
    totalUsed,
    docUsed
  };
}

function renderHit(item, counters) {
  counters.doc += 1;
  const ref = `[D${counters.doc}]`;
  const meta = [
    `source=${item.source_uri}`,
    `title=${item.title || '-'}`,
    item.section_path ? `section=${item.section_path}` : '',
    item.matched_child_id ? `child=${item.matched_child_id}` : '',
    item.context_unit ? `unit=${item.context_unit}` : '',
    item.source_type ? `provider=${item.source_type}` : '',
    item.mcp_server_id ? `mcp_server=${item.mcp_server_id}` : '',
    item.mcp_tool_name ? `mcp_tool=${item.mcp_tool_name}` : '',
    item.start_line && item.end_line ? `lines=${item.start_line}-${item.end_line}` : '',
    item.context_pack_mode ? `pack=${item.context_pack_mode}` : '',
    item.retrieval_rationale ? `why=${item.retrieval_rationale}` : ''
  ].filter(Boolean);
  return `${ref} ${meta.join(' ')}\n${item.text}`;
}

function renderContextContent(items) {
  const counters = { doc: 0 };
  return [...contextIntroLines(), items.map((item) => renderHit(item, counters)).join('\n\n')].join('\n');
}

function orderForRendering(items, ragConfig: any = {}) {
  const cfg = normalizeRagSettings(ragConfig || {});
  return cfg.reversePacking ? [...items].reverse() : [...items];
}

function fitRenderedContentToBudget(packed, budgets, ragConfig: any = {}) {
  const totalBudget = normalizeBudgets(budgets).contextMaxCharsTotal;
  const working = packed.map((item) => ({ ...item }));
  const omitted = [];
  let content = working.length ? renderContextContent(orderForRendering(working, ragConfig)) : '';

  while (working.length > 0 && content.length > totalBudget) {
    const lastIndex = working.length - 1;
    const last = working[lastIndex];
    const currentLength = String(last.text || '').length;
    const nextBudget = currentLength - (content.length - totalBudget) - 16;
    if (nextBudget >= 80) {
      const clipped = packDocHitForBudget(last, nextBudget);
      if (clipped && clipped.length < currentLength) {
        working[lastIndex] = {
          ...last,
          text: clipped,
          context_pack_mode: last.context_pack_mode === 'compacted' ? 'compacted' : 'clipped',
          context_packed_chars: clipped.length
        };
      } else {
        omitted.push({ ...working.pop(), omission_reason: 'rendered_context_budget_exhausted' });
      }
    } else {
      omitted.push({ ...working.pop(), omission_reason: 'rendered_context_budget_exhausted' });
    }

    content = working.length ? renderContextContent(orderForRendering(working, ragConfig)) : '';
  }

  return {
    packed: working,
    omitted,
    content
  };
}

// Selection stays in retrieval order even when citations are rendered in reverse.
// At the first overflow, clip that hit and stop: a small lower-ranked hit must
// not displace stronger evidence merely because it is easier to fit.
function fitContextByPriority(orderedHits, fitsContext, ragConfig) {
  const packed = [];
  const omitted = [];
  let content = '';
  const render = (items) => items.length ? renderContextContent(orderForRendering(items, ragConfig)) : '';
  const fullHits = orderedHits.map((hit) => {
    const fullText = packDocHitForBudget(hit, Number.MAX_SAFE_INTEGER);
    return {
      ...hit,
      text: fullText,
      context_pack_mode: hit.context_compacted ? 'compacted' : hit.graph_budget_clipped ? 'clipped' : 'full',
      context_original_chars: String(hit.text || '').length,
      context_packed_chars: fullText.length
    };
  });
  const fullContent = render(fullHits);
  if (fitsContext(fullContent)) return { packed: fullHits, omitted, content: fullContent };
  for (let index = 0; index < orderedHits.length; index += 1) {
    const hit = orderedHits[index];
    const full = fullHits[index];
    const fullText = full.text;
    const candidateContent = render([...packed, full]);
    if (fullText && fitsContext(candidateContent)) {
      packed.push(full);
      content = candidateContent;
      continue;
    }

    let best = null;
    let low = Math.min(240, fullText.length);
    let high = fullText.length - 1;
    while (low <= high) {
      const budget = Math.floor((low + high) / 2);
      const text = packDocHitForBudget(hit, budget);
      const partial = {
        ...full,
        text,
        context_pack_mode: hit.context_compacted ? 'compacted' : 'clipped',
        context_packed_chars: text.length
      };
      const partialContent = render([...packed, partial]);
      if (text.trim().length >= Math.min(240, fullText.length) && fitsContext(partialContent)) {
        best = { hit: partial, content: partialContent };
        low = budget + 1;
      } else {
        high = budget - 1;
      }
    }
    if (best) {
      packed.push(best.hit);
      content = best.content;
    }
    omitted.push(...orderedHits.slice(index + (best ? 1 : 0)).map((item) => ({
      ...item,
      omission_reason: 'context_token_budget_exhausted'
    })));
    break;
  }
  return { packed, omitted, content };
}

function compactTraceHit(item, index) {
  return {
    rank: index + 1,
    retrieval_order: item.retrieval_order,
    retrieval_tier: item.retrieval_tier,
    source_uri: String(item.source_uri || ''),
    title: String(item.title || ''),
    score: finalScore(item),
    reason: String(item.omission_reason || ''),
    chars: Number(item.context_original_chars || String(item.text || '').length || 0)
  };
}

// The graph cap includes citation metadata and section framing. It is separate
// from the model's total input budget, which can further clip/drop these hits.
function applyGraphTokenBudget(orderedHits, maxTokens) {
  let used = 0;
  const omitted = [];
  const hits = [];
  const cost = hit => estimateTextTokens(`${renderHit({ ...hit,
    text: packDocHitForBudget(hit, Number.MAX_SAFE_INTEGER), context_pack_mode: 'clipped'
  }, { doc: orderedHits.length })}\n\n`);
  for (const hit of orderedHits) {
    if (hit.retrieval_tier !== 'graph_expand') { hits.push(hit); continue; }
    const remaining = Math.max(0, maxTokens - used);
    const fullCost = cost(hit);
    if (fullCost <= remaining) { hits.push(hit); used += fullCost; continue; }
    const source = String(hit.matched_child_text || hit.text || '');
    let best = null;
    let low = Math.min(80, source.length);
    let high = source.length - 1;
    while (low <= high) {
      const size = Math.floor((low + high) / 2);
      const text = buildCenteredExcerpt(source, hit.match_offsets, size);
      const partial = { ...hit, text, matched_child_text: text, matched_child_excerpt: text,
        parent_summary: '', graph_budget_clipped: true, match_offsets: null };
      if (text.trim().length >= Math.min(80, source.length) && cost(partial) <= remaining) {
        best = partial; low = size + 1;
      } else high = size - 1;
    }
    if (best) { hits.push(best); used += cost(best); }
    else omitted.push({ ...hit, omission_reason: 'graph_token_budget_exhausted' });
  }
  return { hits, omitted, tokens: used };
}

function traceIncludedHit(item, index) {
  return {
    citation_id: `D${index + 1}`,
    packed_excerpt: item.text,
    ...(item.wiki_doc_id ? { wiki_doc_id: item.wiki_doc_id } : {}),
    ...(Number.isSafeInteger(item.wiki_revision) && item.wiki_revision > 0 ? { wiki_revision: item.wiki_revision } : {}),
    retrieval_order: item.retrieval_order,
    retrieval_tier: item.retrieval_tier,
    source_uri: String(item.source_uri || ''),
    title: String(item.title || ''),
    section_path: String(item.section_path || ''),
    matched_child_id: String(item.matched_child_id || ''),
    context_unit: String(item.context_unit || ''),
    source_type: String(item.source_type || ''),
    mcp_server_id: String(item.mcp_server_id || ''),
    mcp_server_title: String(item.mcp_server_title || ''),
    mcp_tool_name: String(item.mcp_tool_name || ''),
    start_line: Number(item.start_line || 0),
    end_line: Number(item.end_line || 0),
    pack: String(item.context_pack_mode || ''),
    score: finalScore(item)
  };
}

function buildContextPackage({ docHits, budgets, relevance, ragConfig, trace = {}, fitsContext }: any) {
  const cfg = normalizeRagSettings(ragConfig || {});
  const requestedTopK = Number(trace.requestedTopK || trace.requested_top_k || 0);
  const selected = selectContextHits({
    docHits,
    relevance,
    ragConfig,
    allowScoreBackfill: requestedTopK > 20 && cfg.finalContextChunkCount >= requestedTopK
  });
  const normalizedBudgets = normalizeBudgets(budgets);
  const graphBudget = applyGraphTokenBudget(selected.orderedHits, cfg.graphContextMaxTokens);
  const tokenFitted = typeof fitsContext === 'function'
    ? fitContextByPriority(graphBudget.hits, fitsContext, ragConfig)
    : null;
  const budgeted = tokenFitted || applyBudgets(graphBudget.hits, normalizedBudgets);
  budgeted.omitted.unshift(...graphBudget.omitted);
  const packed = budgeted.packed;

  if (packed.length === 0) {
    return {
      message: null,
      content: '',
      selectedHits: selected.orderedHits,
      packedHits: [],
      omittedHits: [...selected.filteredOutHits, ...budgeted.omitted],
      trace: {
        requested_top_k: Number(trace.requestedTopK || trace.requested_top_k || 0),
        search_candidate_limit: Number(trace.searchCandidateLimit || trace.search_candidate_limit || 0),
        search_candidate_counts: trace.searchCandidateCounts || trace.search_candidate_counts || {},
        retrieved_count: Number(trace.retrievedCount || trace.retrieved_count || (Array.isArray(docHits) ? docHits.length : 0)),
        selected_before_budget_count: selected.orderedHits.length,
        included_count: 0,
        compacted_count: 0,
        clipped_count: 0,
        omitted_count: selected.filteredOutHits.length + budgeted.omitted.length,
        omitted_hits: [...selected.filteredOutHits, ...budgeted.omitted].map(compactTraceHit),
        included_hits: [],
        context_chars: 0,
        graph_context_max_tokens: cfg.graphContextMaxTokens,
        graph_context_estimated_tokens: 0,
        context_docs_budget: tokenFitted ? null : normalizedBudgets.contextDocsMaxChars,
        context_total_budget: tokenFitted ? null : normalizedBudgets.contextMaxCharsTotal
      }
    };
  }

  const fitted = tokenFitted
    ? { ...tokenFitted, omitted: [] }
    : fitRenderedContentToBudget(packed, budgets, ragConfig);
  const omittedHits = [...selected.filteredOutHits, ...budgeted.omitted, ...fitted.omitted];
  const compactedCount = fitted.packed.filter((item) => item.context_pack_mode === 'compacted').length;
  const clippedCount = fitted.packed.filter((item) => item.context_pack_mode === 'clipped').length;
  const renderedHits = orderForRendering(fitted.packed, ragConfig);
  const contextTrace = {
    requested_top_k: Number(trace.requestedTopK || trace.requested_top_k || 0),
    search_candidate_limit: Number(trace.searchCandidateLimit || trace.search_candidate_limit || 0),
    search_candidate_counts: trace.searchCandidateCounts || trace.search_candidate_counts || {},
    retrieved_count: Number(trace.retrievedCount || trace.retrieved_count || (Array.isArray(docHits) ? docHits.length : 0)),
    selected_before_budget_count: selected.orderedHits.length,
    included_count: fitted.packed.length,
    compacted_count: compactedCount,
    clipped_count: clippedCount,
    omitted_count: omittedHits.length,
    omitted_hits: omittedHits.map(compactTraceHit),
    included_hits: renderedHits.map(traceIncludedHit),
    context_chars: fitted.content.length,
    graph_context_max_tokens: cfg.graphContextMaxTokens,
    graph_context_estimated_tokens: renderedHits.reduce((sum, hit, index) => sum + (hit.retrieval_tier === 'graph_expand'
      ? estimateTextTokens(`${renderHit(hit, { doc: index })}\n\n`) : 0), 0),
    context_docs_budget: tokenFitted ? null : normalizedBudgets.contextDocsMaxChars,
    context_total_budget: tokenFitted ? null : normalizedBudgets.contextMaxCharsTotal
  };
  return {
    message: fitted.packed.length ? { role: 'system', content: fitted.content } : null,
    content: fitted.content,
    selectedHits: selected.orderedHits,
    packedHits: fitted.packed,
    omittedHits,
    trace: contextTrace
  };
}

function buildContextMessage({ docHits, budgets, relevance, ragConfig }) {
  const contextPackage = buildContextPackage({ docHits, budgets, relevance, ragConfig });
  return contextPackage.message;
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
  buildContextPackage,
  injectAfterFirstSystem,
  selectContextHits
};
