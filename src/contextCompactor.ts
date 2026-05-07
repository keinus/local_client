const { modelJsonChat, canUseModelRuntime } = require('./analysisModel');
const {
  buildSearchFingerprint,
  compactWhitespace,
  scoreTextQuery,
  tokenizeForSearch
} = require('./textNormalization');

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function normalizeCompactionSettings(ragConfig: any = {}) {
  const raw = ragConfig && typeof ragConfig === 'object' ? ragConfig : {};
  return {
    enabled: raw.contextCompactionEnabled !== false,
    useLlm: raw.contextCompactionUseLlm !== false,
    targetChars: clampInt(raw.contextCompactionTargetChars, 1800, 600, 8000),
    maxDocs: clampInt(raw.contextCompactionMaxDocs, 12, 1, 20),
    timeoutMs: clampInt(raw.contextCompactionTimeoutMs, 20000, 1000, 120000)
  };
}

function clipPreservingLines(text, maxChars) {
  const source = String(text || '').trim();
  if (source.length <= maxChars) return source;
  const lines = source.split(/\r?\n/);
  const out = [];
  let used = 0;
  for (const line of lines) {
    const next = out.length ? used + line.length + 1 : used + line.length;
    if (next > maxChars) break;
    out.push(line);
    used = next;
  }
  const clipped = out.join('\n').trim();
  if (clipped.length >= Math.min(240, maxChars)) return clipped;
  return source.slice(0, maxChars).trim();
}

function splitMarkdownBlocks(markdown) {
  return String(markdown || '')
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);
}

function isMetadataBlock(block) {
  const text = String(block || '').trim();
  return /^---\n[\s\S]*?\n---$/.test(text) ||
    /^[-*]\s+(ATT&CK ID|STIX ID|Type|Domain|Tactics?|URL|Parent technique|Platforms?):/im.test(text) ||
    /^(source|domain|attack_id|stix_id|type|name|tactics):/im.test(text);
}

function fallbackCompactBody(hit, query, targetChars) {
  const body = String(hit?.raw_body_text || hit?.matched_child_text || hit?.text || '').trim();
  if (!body || body.length <= targetChars) return body;

  const fingerprint = buildSearchFingerprint([
    query,
    hit?.title || '',
    hit?.section_path || ''
  ].join(' '), { dropStopwords: true, maxTokens: 32 });
  const blocks = splitMarkdownBlocks(body);
  const scored = blocks.map((block, index) => {
    const match = scoreTextQuery(block, fingerprint, { tokenWeight: 2, exactWeight: 8, ngramWeight: 0.04 });
    const headingBonus = /^#{1,3}\s+/.test(block) ? 2 : 0;
    const metadataBonus = isMetadataBlock(block) ? 4 : 0;
    const earlyBonus = index < 4 ? 1.5 - (index * 0.25) : 0;
    return {
      block,
      index,
      score: Number(match.score || 0) + headingBonus + metadataBonus + earlyBonus
    };
  });

  const keepIndexes = new Set<number>();
  for (const row of scored) {
    if (row.index < 2 || isMetadataBlock(row.block) || /^#{1,3}\s+/.test(row.block)) {
      keepIndexes.add(row.index);
    }
  }
  scored
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, 10)
    .forEach((row) => keepIndexes.add(row.index));

  const selected = [...keepIndexes]
    .sort((a, b) => a - b)
    .map((index) => blocks[index])
    .filter(Boolean);
  const compacted = selected.join('\n\n').trim();
  return clipPreservingLines(compacted || compactWhitespace(body), targetChars);
}

function buildCompactPrompts({ hit, query, targetChars }) {
  const payload = {
    query: String(query || ''),
    target_chars: Number(targetChars || 1800),
    source_uri: String(hit?.source_uri || ''),
    title: String(hit?.title || ''),
    body_markdown: String(hit?.raw_body_text || hit?.matched_child_text || hit?.text || '').slice(0, 50000)
  };
  return {
    systemPrompt: [
      'You compress source body text for retrieval-augmented generation.',
      'Return strict JSON only. Do not wrap JSON in Markdown.',
      'Use only facts present in body_markdown. Do not invent, infer, or fill gaps.',
      'This is not a generic summary. Keep concrete evidence needed to answer the query: identifiers, lists, relationships, constraints, exceptions, names, dates, numbers, tables, and caveats.',
      'Preserve important source wording when possible. Keep the compact_body within target_chars.',
      'Schema: {"compact_body":"body-derived query-focused compact text","preserved_facts":["..."],"source_excerpts":[{"text":"short original excerpt","locator":"optional section or line"}],"dropped_reason":"..."}'
    ].join('\n'),
    userPrompt: [
      'Compact this source body for the query.',
      'Context JSON:',
      JSON.stringify(payload)
    ].join('\n\n')
  };
}

function normalizeLlmCompact(parsed, hit, query, targetChars) {
  const compactBody = String(parsed?.compact_body || parsed?.compactBody || '').trim();
  if (!compactBody) return null;
  const excerpts = Array.isArray(parsed?.source_excerpts || parsed?.sourceExcerpts)
    ? (parsed.source_excerpts || parsed.sourceExcerpts)
        .map((row) => ({
          text: String(row?.text || '').trim().slice(0, 400),
          locator: String(row?.locator || '').trim().slice(0, 120)
        }))
        .filter((row) => row.text)
        .slice(0, 3)
    : [];
  const facts = Array.isArray(parsed?.preserved_facts || parsed?.preservedFacts)
    ? (parsed.preserved_facts || parsed.preservedFacts).map((value) => String(value || '').trim()).filter(Boolean).slice(0, 12)
    : [];
  const body = clipPreservingLines(compactBody, targetChars);
  const sourceExcerptBlock = excerpts.length
    ? [
        '',
        'Source excerpts:',
        ...excerpts.map((row) => `- ${row.locator ? `${row.locator}: ` : ''}${row.text}`)
      ].join('\n')
    : '';
  const factsBlock = facts.length
    ? [
        '',
        'Preserved facts:',
        ...facts.map((fact) => `- ${fact}`)
      ].join('\n')
    : '';
  const compactedText = clipPreservingLines(`${body}${factsBlock}${sourceExcerptBlock}`.trim(), targetChars);
  return {
    ...hit,
    text: compactedText,
    matched_child_text: compactedText,
    matched_child_excerpt: '',
    context_compacted: true,
    compact_mode: 'llm',
    compact_target_chars: targetChars,
    compact_query_tokens: tokenizeForSearch(query, { dropStopwords: true, maxTokens: 16 }),
    compact_source_chars: String(hit?.text || '').length,
    compact_error: ''
  };
}

function passthroughCompactedHit(hit, query, targetChars) {
  const body = String(hit?.text || hit?.matched_child_text || hit?.raw_body_text || '').trim();
  return {
    ...hit,
    text: body,
    matched_child_text: body,
    matched_child_excerpt: '',
    context_compacted: true,
    compact_mode: 'passthrough_under_target',
    compact_target_chars: targetChars,
    compact_query_tokens: tokenizeForSearch(query, { dropStopwords: true, maxTokens: 16 }),
    compact_source_chars: String(hit?.text || '').length,
    compact_error: ''
  };
}

function fallbackCompactHit(hit, query, targetChars, error = '') {
  const body = fallbackCompactBody(hit, query, targetChars);
  return {
    ...hit,
    text: body,
    matched_child_text: body,
    matched_child_excerpt: '',
    context_compacted: true,
    compact_mode: error ? 'fallback_after_error' : 'fallback',
    compact_target_chars: targetChars,
    compact_query_tokens: tokenizeForSearch(query, { dropStopwords: true, maxTokens: 16 }),
    compact_source_chars: String(hit?.text || '').length,
    compact_error: String(error || '').slice(0, 240)
  };
}

async function compactHitForContext(hit, options: any = {}) {
  const settings = normalizeCompactionSettings(options.ragConfig || {});
  const targetChars = clampInt(options.targetChars, settings.targetChars, 600, 8000);
  const query = String(options.query || '');
  const runtime = {
    ...(options.upstreamConfig || {}),
    timeoutMs: Math.min(
      Number(options.upstreamConfig?.timeoutMs || settings.timeoutMs || 20000),
      settings.timeoutMs
    )
  };

  if (settings.useLlm && canUseModelRuntime(runtime)) {
    try {
      const prompts = buildCompactPrompts({ hit, query, targetChars });
      const parsed = await modelJsonChat({
        runtime,
        systemPrompt: prompts.systemPrompt,
        userPrompt: prompts.userPrompt,
        timeoutCode: 'context_compaction_timeout'
      });
      const normalized = normalizeLlmCompact(parsed, hit, query, targetChars);
      if (normalized && String(normalized.text || '').trim()) return normalized;
      return fallbackCompactHit(hit, query, targetChars, 'context_compaction_empty');
    } catch (err) {
      return fallbackCompactHit(hit, query, targetChars, err?.message || 'context_compaction_failed');
    }
  }

  return fallbackCompactHit(hit, query, targetChars);
}

async function compactHitsForContext(hits, options: any = {}) {
  const settings = normalizeCompactionSettings(options.ragConfig || {});
  if (!settings.enabled) return Array.isArray(hits) ? hits : [];
  const rows = Array.isArray(hits) ? hits : [];
  const targetChars = clampInt(options.targetChars, settings.targetChars, 600, 8000);
  const compactAll = options.compactAll === true;
  const maxLlmDocs = compactAll ? settings.maxDocs : rows.length;
  const candidates = rows
    .map((hit, index) => ({ hit, index, chars: String(hit?.text || '').length }))
    .filter((row) => compactAll || row.chars > targetChars)
    .slice(0, compactAll ? rows.length : settings.maxDocs);
  const compacted = new Map();

  for (const row of candidates) {
    if (compactAll && row.chars <= targetChars) {
      compacted.set(row.index, passthroughCompactedHit(row.hit, options.query, targetChars));
      continue;
    }
    const ragConfig = compactAll && row.index >= maxLlmDocs
      ? { ...(options.ragConfig || {}), contextCompactionUseLlm: false }
      : options.ragConfig;
    compacted.set(row.index, await compactHitForContext(row.hit, { ...options, ragConfig, targetChars }));
  }

  return rows.map((hit, index) => compacted.get(index) || hit);
}

module.exports = {
  normalizeCompactionSettings,
  fallbackCompactBody,
  compactHitForContext,
  compactHitsForContext
};
