const { resolveRerankerRuntime } = require('./ragOptions');
const { buildSearchFingerprint, countTokenMatches, scoreTextQuery, tokenizeForSearch, unique } = require('./textNormalization');

function normalizeTerm(term) {
  return String(term || '').trim().normalize('NFKC').toLocaleLowerCase();
}

function queryTerms(query) {
  return tokenizeForSearch(query, { maxTokens: 24, dropStopwords: true })
    .map(normalizeTerm)
    .filter(Boolean)
    .slice(0, 24);
}

function countMatches(source, terms) {
  const matched = countTokenMatches(source, terms);
  return { matches: matched.length, matched };
}

function reciprocal(rank) {
  const n = Number(rank);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return 1 / (60 + n);
}

function buildRationale(hit, matchedTerms, matchedPathTokens, matchedSymbols) {
  const parts = [];
  if (matchedTerms.length) parts.push(`matched terms=${matchedTerms.slice(0, 6).join(',')}`);
  if (matchedPathTokens.length) parts.push(`path=${matchedPathTokens.slice(0, 4).join(',')}`);
  if (matchedSymbols.length) parts.push(`symbols=${matchedSymbols.slice(0, 4).join(',')}`);
  if (hit.dense_rank) parts.push(`dense#${hit.dense_rank}`);
  if (hit.sparse_rank) parts.push(`sparse#${hit.sparse_rank}`);
  return parts.join(' | ');
}

function tagRerankMetadata(rows, metadata) {
  return rows.map((row) => ({
    ...row,
    reranker_provider: metadata.provider,
    reranker_effective_provider: metadata.effectiveProvider || metadata.provider,
    reranker_fallback_used: Boolean(metadata.fallbackUsed),
    reranker_fallback_reason: String(metadata.fallbackReason || '')
  }));
}

function heuristicMetadata(provider, effectiveProvider, fallbackUsed, fallbackReason = '') {
  return {
    provider: provider || 'heuristic',
    effectiveProvider: effectiveProvider || 'heuristic',
    fallbackUsed: Boolean(fallbackUsed),
    fallbackReason: String(fallbackReason || '')
  };
}

function resolveProviderPreconditionError(runtime) {
  if (!String(runtime.baseUrl || '').trim()) {
    return new Error('reranker_base_url_required');
  }
  if (!String(runtime.model || '').trim()) {
    return new Error('reranker_model_required');
  }
  return null;
}

function heuristicRerank(query, candidates, metadata = {}) {
  const terms = queryTerms(query);
  const queryFingerprint = buildSearchFingerprint(query, { maxTokens: 48, dropStopwords: true });
  return (Array.isArray(candidates) ? candidates : [])
    .map((candidate) => {
      const body = String(candidate.retrieval_text || candidate.text || candidate.snippet || '');
      const path = String(candidate.path || candidate.source_uri || '');
      const symbols = String(candidate.symbols || candidate.matched_symbols || '');
      const termStats = countMatches(body, terms);
      const pathStats = countMatches(path, terms);
      const symbolStats = countMatches(symbols, terms);

      const baseScore = Number(candidate.score || 0);
      const denseSignal = reciprocal(candidate.dense_rank) * 3.4;
      const sparseSignal = reciprocal(candidate.sparse_rank) * 3.8;
      const bodySemantic = scoreTextQuery(body, queryFingerprint, { tokenWeight: 1.2, exactWeight: 1.6, ngramWeight: 0.05 }).score;
      const pathSemantic = scoreTextQuery(path, queryFingerprint, { tokenWeight: 1.6, exactWeight: 0.8, ngramWeight: 0.05 }).score;
      const symbolSemantic = scoreTextQuery(symbols, queryFingerprint, { tokenWeight: 2.0, exactWeight: 0.8, ngramWeight: 0.05 }).score;
      const matchSignal = termStats.matches * 2.2 + pathStats.matches * 2.6 + symbolStats.matches * 2.9 + bodySemantic + pathSemantic + symbolSemantic;
      const exactPhrase = terms.length > 1 && buildSearchFingerprint(body).normalized.includes(queryFingerprint.normalized) ? 1.4 : 0;
      const rerankScore = baseScore * 20 + denseSignal + sparseSignal + matchSignal + exactPhrase;

      return {
        ...candidate,
        rerank_score: rerankScore,
        matched_terms: termStats.matched,
        matched_path_tokens: pathStats.matched,
        matched_symbols: symbolStats.matched,
        retrieval_rationale: buildRationale(candidate, termStats.matched, pathStats.matched, symbolStats.matched)
      };
    })
    .sort(
      (a, b) =>
        Number(b.rerank_score || 0) - Number(a.rerank_score || 0) ||
        String(a.source_diversity_group || a.path || a.source_uri || '').localeCompare(
          String(b.source_diversity_group || b.path || b.source_uri || '')
        )
    )
    .map((row) => ({
      ...row,
      reranker_provider: metadata.provider || 'heuristic',
      reranker_effective_provider: metadata.effectiveProvider || metadata.provider || 'heuristic',
      reranker_fallback_used: Boolean(metadata.fallbackUsed),
      reranker_fallback_reason: String(metadata.fallbackReason || '')
    }));
}

function completionUrls(baseUrl) {
  const normalized = String(baseUrl || '').trim().replace(/\/$/, '');
  if (!normalized) return [];
  if (
    normalized.endsWith('/v1/chat/completions') ||
    normalized.endsWith('/api/v1/chat/completions') ||
    normalized.endsWith('/api/chat/completions')
  ) {
    return [normalized];
  }
  return [`${normalized}/v1/chat/completions`, `${normalized}/api/v1/chat/completions`, `${normalized}/api/chat/completions`];
}

function extractJson(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(raw.slice(start, end + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

async function callModelReranker(query, candidates, runtime) {
  const payload = (Array.isArray(candidates) ? candidates : []).map((candidate, index) => ({
    index,
    source: String(candidate.path || candidate.source_uri || ''),
    title: String(candidate.title || ''),
    section: String(candidate.section_path || ''),
    symbols: String(candidate.symbols || ''),
    excerpt: String(candidate.excerpt || candidate.text || candidate.snippet || '').slice(0, 800)
  }));
  const prompt = [
    'Return strict JSON only.',
    'Rank the candidates for answering the query.',
    'JSON schema: {"items":[{"index":0,"score":0.0,"reason":"","matched_terms":[],"matched_symbols":[],"matched_path_tokens":[]}]}',
    `Query: ${query}`,
    `Candidates: ${JSON.stringify(payload)}`
  ].join('\n');

  let fallback = null;
  for (const url of completionUrls(runtime.baseUrl)) {
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(runtime.token ? { Authorization: `Bearer ${runtime.token}` } : {})
      },
      body: JSON.stringify({
        model: runtime.model,
        stream: false,
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'You are a retrieval reranker. Return only valid JSON. Favor semantically relevant passages and exact path/symbol matches when the query is code-oriented.'
          },
          { role: 'user', content: prompt }
        ]
      })
    });

    if (resp.ok) {
      const body = await resp.json();
      const content = body?.choices?.[0]?.message?.content;
      const parsed = extractJson(content);
      if (!parsed || !Array.isArray(parsed.items)) {
        throw new Error('reranker_invalid_json');
      }
      const byIndex = new Map(parsed.items.map((item) => [Number(item?.index), item]));
      return tagRerankMetadata(
        candidates
          .map((candidate, index) => {
            const ranked = byIndex.get(index);
            if (!ranked) return null;
            const rerankScore = Number(ranked.score);
            return {
              ...candidate,
              rerank_score: Number.isFinite(rerankScore) ? rerankScore : Number(candidate.score || 0),
              retrieval_rationale: String(ranked.reason || candidate.retrieval_rationale || ''),
              matched_terms: unique((Array.isArray(ranked.matched_terms) ? ranked.matched_terms : []).map(normalizeTerm)),
              matched_symbols: unique((Array.isArray(ranked.matched_symbols) ? ranked.matched_symbols : []).map(normalizeTerm)),
              matched_path_tokens: unique((Array.isArray(ranked.matched_path_tokens) ? ranked.matched_path_tokens : []).map(normalizeTerm))
            };
          })
          .filter(Boolean)
          .sort((a, b) => Number(b.rerank_score || 0) - Number(a.rerank_score || 0)),
        { provider: runtime.provider, effectiveProvider: runtime.provider, fallbackUsed: false }
      );
    }

    if (resp.status === 404 || resp.status === 405) {
      fallback = resp;
      continue;
    }
    const detail = await resp.text();
    throw new Error(`reranker_request_failed:${resp.status}:${detail.slice(0, 256)}`);
  }

  if (fallback) throw new Error(`reranker_request_failed:${fallback.status}`);
  throw new Error('reranker_request_failed');
}

async function rerankCandidates({ query, candidates, ragConfig = {}, upstreamConfig = {} }) {
  const runtime = resolveRerankerRuntime(ragConfig, upstreamConfig);
  const limited = (Array.isArray(candidates) ? candidates : []).slice(0, runtime.candidateCount);
  if (!runtime.enabled || limited.length === 0) {
    return tagRerankMetadata(
      limited.map((candidate) => ({
        ...candidate,
        rerank_score: Number(candidate.score || 0),
        retrieval_rationale: candidate.retrieval_rationale || ''
      })),
      { provider: runtime.provider || 'disabled', effectiveProvider: 'disabled', fallbackUsed: false }
    );
  }

  if (runtime.provider === 'heuristic') {
    return heuristicRerank(query, limited, {
      ...heuristicMetadata(runtime.provider || 'heuristic', 'heuristic', false)
    });
  }

  const providerPreconditionError = resolveProviderPreconditionError(runtime);
  if (providerPreconditionError) {
    if (String(runtime.fallbackPolicy || '') !== 'fallback_to_heuristic') {
      throw providerPreconditionError;
    }
    return heuristicRerank(query, limited, {
      ...heuristicMetadata(runtime.provider, 'heuristic', true, providerPreconditionError.message)
    });
  }

  try {
    return await callModelReranker(query, limited, runtime);
  } catch (err) {
    if (String(runtime.fallbackPolicy || '') !== 'fallback_to_heuristic') {
      throw err;
    }
    return heuristicRerank(query, limited, {
      ...heuristicMetadata(
        runtime.provider,
        'heuristic',
        true,
        err && err.message ? err.message : 'reranker_provider_failed'
      )
    });
  }
}

module.exports = {
  rerankCandidates
};
