const { modelJsonChat, canUseModelRuntime } = require('./analysisModel');
const { buildCenteredExcerpt, buildSearchFingerprint, findBestMatchOffsets, tokenizeForSearch } = require('./textNormalization');
const { formatPrompt } = require('./promptResources');

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function normalizeTargetChars(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.max(1, Math.min(8000, Math.floor(n)));
}

function normalizeCompactionSettings(ragConfig: any = {}) {
  const raw = ragConfig && typeof ragConfig === 'object' ? ragConfig : {};
  return {
    enabled: raw.contextCompactionEnabled !== false,
    timeoutMs: clampInt(raw.contextCompactionTimeoutMs, 20000, 1000, 120000)
  };
}

function clipPreservingLines(text, maxChars) {
  const source = String(text || '').trim();
  if (!maxChars || source.length <= maxChars) return source;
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

function compactSourceForPrompt(hit, query, maxChars = 50000) {
  const matched = String(hit?.matched_child_text || hit?.matched_child_excerpt || '').trim();
  const source = String(hit?.raw_body_text || hit?.text || '').trim();
  if (matched) {
    if (!source || matched.length >= maxChars) return matched.slice(0, maxChars);
    const remaining = Math.max(0, maxChars - matched.length - 32);
    if (!remaining) return matched.slice(0, maxChars);
    const offsets = findBestMatchOffsets(source, buildSearchFingerprint(query || matched, { maxTokens: 24 }));
    const surrounding = buildCenteredExcerpt(source, offsets, remaining);
    return [`Matched retrieval passage:\n${matched}`, surrounding ? `Surrounding document excerpt:\n${surrounding}` : '']
      .filter(Boolean)
      .join('\n\n')
      .slice(0, maxChars);
  }
  if (!source) return '';
  const offsets = findBestMatchOffsets(source, buildSearchFingerprint(query, { maxTokens: 24 }));
  return buildCenteredExcerpt(source, offsets, maxChars);
}

function buildCompactPrompts({ hit, query, targetChars }) {
  const payload = {
    query: String(query || ''),
    target_chars: Number(targetChars || 0),
    source_uri: String(hit?.source_uri || ''),
    title: String(hit?.title || ''),
    body_markdown: compactSourceForPrompt(hit, query, 50000)
  };
  return {
    systemPrompt: formatPrompt('context/compaction.system.md'),
    userPrompt: formatPrompt('context/compaction.user.md', {
      contextJson: JSON.stringify(payload)
    })
  };
}

function compactMetadata(hit, query, targetChars, error = '') {
  return {
    compact_target_chars: targetChars,
    compact_query_tokens: tokenizeForSearch(query, { dropStopwords: true, maxTokens: 16 }),
    compact_source_chars: String(hit?.text || hit?.matched_child_text || hit?.raw_body_text || '').length,
    compact_error: String(error || '').slice(0, 240)
  };
}

function skippedCompactHit(hit, query, targetChars, error) {
  return {
    ...hit,
    compact_mode: 'llm_skipped',
    ...compactMetadata(hit, query, targetChars, error)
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
    sibling_before_text: '',
    sibling_after_text: '',
    parent_summary: '',
    context_compacted: true,
    compact_mode: 'llm',
    ...compactMetadata(hit, query, targetChars)
  };
}

async function compactHitForContext(hit, options: any = {}) {
  const settings = normalizeCompactionSettings(options.ragConfig || {});
  if (!settings.enabled) return hit;

  const targetChars = normalizeTargetChars(options.targetChars);
  const query = String(options.query || '');
  if (!targetChars) return skippedCompactHit(hit, query, 0, 'context_compaction_target_required');

  const runtime = {
    ...(options.upstreamConfig || {}),
    timeoutMs: Math.min(
      Number(options.upstreamConfig?.timeoutMs || settings.timeoutMs || 20000),
      settings.timeoutMs
    )
  };
  if (!canUseModelRuntime(runtime)) {
    return skippedCompactHit(hit, query, targetChars, 'context_compaction_model_unavailable');
  }

  try {
    const prompts = buildCompactPrompts({ hit, query, targetChars });
    const parsed = await modelJsonChat({
      runtime,
      systemPrompt: prompts.systemPrompt,
      userPrompt: prompts.userPrompt,
      signal: options.signal,
      onActivity: options.onActivity,
      timeoutCode: 'context_compaction_timeout'
    });
    const normalized = normalizeLlmCompact(parsed, hit, query, targetChars);
    if (normalized && String(normalized.text || '').trim()) return normalized;
    return skippedCompactHit(hit, query, targetChars, 'context_compaction_empty');
  } catch (err) {
    // Parent cancellation/idle timeout must stop the whole fallback, including
    // later documents and the final retry, after the model socket is closed.
    if (options.signal?.aborted) throw err;
    return skippedCompactHit(hit, query, targetChars, err?.message || 'context_compaction_failed');
  }
}

async function compactHitsForContext(hits, options: any = {}) {
  const settings = normalizeCompactionSettings(options.ragConfig || {});
  const rows = Array.isArray(hits) ? hits : [];
  if (!settings.enabled) return rows;

  const targetChars = normalizeTargetChars(options.targetChars);
  if (!targetChars) return rows;

  const compactAll = options.compactAll === true;
  const candidates = rows
    .map((hit, index) => ({ hit, index, chars: String(hit?.text || '').length }))
    .filter((row) => compactAll || row.chars > targetChars);
  const compacted = new Map();

  for (const row of candidates) {
    compacted.set(row.index, await compactHitForContext(row.hit, { ...options, targetChars }));
  }

  return rows.map((hit, index) => compacted.get(index) || hit);
}

module.exports = {
  compactSourceForPrompt,
  normalizeCompactionSettings,
  compactHitForContext,
  compactHitsForContext
};
