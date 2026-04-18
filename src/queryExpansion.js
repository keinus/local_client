const { resolveQueryExpansionRuntime } = require('./ragOptions');
const { splitIdentifier, tokenizeForSearch, unique, buildSearchFingerprint } = require('./textNormalization');

const BILINGUAL_HINTS = Object.freeze({
  '토큰': ['token'],
  '함수': ['function', 'method'],
  '클래스': ['class'],
  '파일': ['file', 'path'],
  '경로': ['path'],
  '모듈': ['module'],
  '심볼': ['symbol'],
  '읽는': ['load', 'read'],
  '읽기': ['load', 'read'],
  '불러오는': ['load', 'read'],
  '저장': ['store', 'save', 'write'],
  '저장하는': ['store', 'save', 'write'],
  '구조': ['structure', 'architecture'],
  '흐름': ['flow'],
  '의존성': ['dependency'],
  '그래프': ['graph']
});

function heuristicExpandQuery(query, route, ragConfig = {}) {
  const text = String(query || '').trim();
  if (!text) return [];
  const baseTokens = tokenizeForSearch(text, { maxTokens: 24, includeIdentifierParts: false, dropStopwords: true });
  const fingerprint = buildSearchFingerprint(text, { maxTokens: 24, dropStopwords: true });
  const expansions = [];

  if (route?.queryClass === 'code-symbol' || route?.queryClass === 'keyword') {
    const splitTerms = unique(baseTokens.flatMap((token) => splitIdentifier(token))).filter((term) => !baseTokens.includes(term));
    if (splitTerms.length) {
      expansions.push(unique([...baseTokens, ...splitTerms]).join(' '));
    }
    const translated = unique(
      baseTokens.flatMap((token) => {
        if (BILINGUAL_HINTS[token]) return BILINGUAL_HINTS[token];
        return [];
      })
    );
    if (translated.length) {
      expansions.push(unique([...baseTokens, ...translated]).join(' '));
    }
  }

  if (route?.queryClass === 'multi-hop' || route?.queryClass === 'global/theme') {
    const summaryHint = fingerprint.tokens.some((token) => /[가-힣]/.test(token))
      ? `${text} 구조 흐름 관계 요약`
      : `${text} architecture flow responsibilities`;
    expansions.push(summaryHint);
  }

  if (ragConfig?.hydeEnabled) {
    if (route?.queryClass === 'multi-hop' || route?.queryClass === 'global/theme') {
      expansions.push(
        fingerprint.tokens.some((token) => /[가-힣]/.test(token))
          ? `${text} 를 설명하는 관련 문서와 코드 경로`
          : `Relevant documentation and code paths that explain: ${text}`
      );
    }
  }

  return unique(expansions)
    .filter((candidate) => candidate && candidate !== text)
    .slice(0, Number(ragConfig?.queryExpansionMaxQueries || 2));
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

function expansionMetadata(provider, effectiveProvider, fallbackUsed, fallbackReason = '') {
  return {
    provider: provider || 'heuristic',
    effectiveProvider: effectiveProvider || 'heuristic',
    fallbackUsed: Boolean(fallbackUsed),
    fallbackReason: String(fallbackReason || '')
  };
}

function resolveProviderPreconditionError(runtime) {
  if (!String(runtime.baseUrl || '').trim()) {
    return new Error('query_expansion_base_url_required');
  }
  if (!String(runtime.model || '').trim()) {
    return new Error('query_expansion_model_required');
  }
  return null;
}

async function modelExpandQuery(query, route, runtime) {
  const prompt = [
    'Return strict JSON only.',
    'Generate short search query rewrites for retrieval.',
    'Keep the same language as the input unless a bilingual expansion is obviously useful.',
    'JSON schema: {"queries":["..."]}',
    `Route: ${route?.queryClass || 'semantic-local'}`,
    `Original query: ${query}`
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
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'You generate retrieval-oriented query rewrites. Return JSON only. Keep each query concise and focused.'
          },
          { role: 'user', content: prompt }
        ]
      })
    });

    if (resp.ok) {
      const body = await resp.json();
      const content = body?.choices?.[0]?.message?.content;
      const parsed = extractJson(content);
      const queries = unique((Array.isArray(parsed?.queries) ? parsed.queries : []).map((item) => String(item || '').trim()))
        .filter(Boolean)
        .filter((item) => item !== String(query || '').trim())
        .slice(0, runtime.maxQueries);
      return queries;
    }

    if (resp.status === 404 || resp.status === 405) {
      fallback = resp;
      continue;
    }
    const detail = await resp.text();
    throw new Error(`query_expansion_request_failed:${resp.status}:${detail.slice(0, 256)}`);
  }

  if (fallback) throw new Error(`query_expansion_request_failed:${fallback.status}`);
  throw new Error('query_expansion_request_failed');
}

async function expandQueryDetailed(query, route, ragConfig = {}, upstreamConfig = {}) {
  const runtime = resolveQueryExpansionRuntime(ragConfig, upstreamConfig);
  if (runtime.maxQueries <= 0) {
    return {
      queries: [],
      metadata: {
        provider: runtime.provider || 'disabled',
        effectiveProvider: 'disabled',
        fallbackUsed: false,
        fallbackReason: ''
      }
    };
  }

  if (runtime.provider === 'heuristic') {
    return {
      queries: heuristicExpandQuery(query, route, ragConfig),
      metadata: expansionMetadata(runtime.provider || 'heuristic', 'heuristic', false)
    };
  }

  const providerPreconditionError = resolveProviderPreconditionError(runtime);
  if (providerPreconditionError) {
    if (String(runtime.fallbackPolicy || '') !== 'fallback_to_heuristic') {
      throw providerPreconditionError;
    }
    return {
      queries: heuristicExpandQuery(query, route, ragConfig),
      metadata: expansionMetadata(runtime.provider, 'heuristic', true, providerPreconditionError.message)
    };
  }

  try {
    return {
      queries: await modelExpandQuery(query, route, runtime),
      metadata: expansionMetadata(runtime.provider, runtime.provider, false)
    };
  } catch (err) {
    if (String(runtime.fallbackPolicy || '') !== 'fallback_to_heuristic') {
      throw err;
    }
    return {
      queries: heuristicExpandQuery(query, route, ragConfig),
      metadata: expansionMetadata(
        runtime.provider,
        'heuristic',
        true,
        err && err.message ? err.message : 'query_expansion_provider_failed'
      )
    };
  }
}

async function expandQuery(query, route, ragConfig = {}, upstreamConfig = {}) {
  const result = await expandQueryDetailed(query, route, ragConfig, upstreamConfig);
  return result.queries;
}

module.exports = {
  expandQuery,
  expandQueryDetailed
};
