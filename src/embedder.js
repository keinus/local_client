const crypto = require('node:crypto');
const {
  DEFAULT_EMBED_DIM,
  LEGACY_HASH_EMBEDDING_MODEL_ID,
  BUILTIN_LEXICAL_EMBEDDING_MODEL_ID,
  resolveEmbeddingRuntime
} = require('./ragOptions');
const { tokenizeForSearch, splitIdentifier, charNgramArray } = require('./textNormalization');

const EMBED_DIM = DEFAULT_EMBED_DIM;
const MAX_TOKENS = 512;
const QUERY_PREFIX = 'Represent this sentence for searching relevant passages: ';

function tokenize(text) {
  return tokenizeForSearch(text, { maxTokens: MAX_TOKENS * 2, includeIdentifierParts: false });
}

function truncateTokens(tokens, maxTokens = MAX_TOKENS) {
  if (!Array.isArray(tokens)) return [];
  if (tokens.length <= maxTokens) return tokens;
  return tokens.slice(0, maxTokens);
}

function hash32(input) {
  const h = crypto.createHash('sha256').update(String(input || '')).digest();
  return h.readUInt32LE(0);
}

function l2Normalize(vec) {
  let norm2 = 0;
  for (let i = 0; i < vec.length; i += 1) norm2 += vec[i] * vec[i];
  const norm = Math.sqrt(norm2) || 1;
  for (let i = 0; i < vec.length; i += 1) vec[i] /= norm;
  return vec;
}

function lexicalTokenStream(text) {
  const baseTokens = tokenizeForSearch(String(text || ''), { maxTokens: MAX_TOKENS, includeIdentifierParts: false });
  const enriched = [];
  for (const token of baseTokens) {
    enriched.push(token);
    const parts = splitIdentifier(token);
    for (const part of parts) {
      if (part !== token) enriched.push(part);
    }
  }
  const source = truncateTokens(enriched, MAX_TOKENS);
  const tri = charNgramArray(source.join(' '), 3, { maxNgrams: MAX_TOKENS }).slice(0, MAX_TOKENS);
  return { source, tri };
}

function hashedEmbed(text, dimensions = EMBED_DIM) {
  const tokens = truncateTokens(tokenize(text));
  const vec = new Float32Array(dimensions);
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i];
    const h = hash32(`${i}:${t}`);
    const idx = h % dimensions;
    const sign = ((h >>> 1) & 1) === 0 ? 1 : -1;
    vec[idx] += sign;
  }
  return Array.from(l2Normalize(vec));
}

function lexicalEmbed(text, dimensions = EMBED_DIM) {
  const { source, tri } = lexicalTokenStream(text);
  const vec = new Float32Array(dimensions);

  source.forEach((token, index) => {
    const h = hash32(`tok:${token}`);
    const idx = h % dimensions;
    const sign = ((h >>> 1) & 1) === 0 ? 1 : -1;
    const weight = token.length > 12 ? 1.4 : token.length > 6 ? 1.15 : 1.0;
    vec[idx] += sign * weight;

    const posHash = hash32(`pos:${index}:${token}`);
    vec[posHash % dimensions] += (((posHash >>> 2) & 1) === 0 ? 0.25 : -0.25) * weight;
  });

  tri.forEach((token) => {
    const h = hash32(`tri:${token}`);
    const idx = h % dimensions;
    const sign = ((h >>> 3) & 1) === 0 ? 1 : -1;
    vec[idx] += sign * 0.35;
  });

  return Array.from(l2Normalize(vec));
}

function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let an = 0;
  let bn = 0;
  for (let i = 0; i < a.length; i += 1) {
    const av = Number(a[i] || 0);
    const bv = Number(b[i] || 0);
    dot += av * bv;
    an += av * av;
    bn += bv * bv;
  }
  const denom = Math.sqrt(an) * Math.sqrt(bn);
  if (!denom) return 0;
  return dot / denom;
}

function normalizeEmbeddingRows(rows, dimensions) {
  if (!Array.isArray(rows)) return [];
  return rows.map((row) => {
    const vector = Array.isArray(row) ? row : Array.isArray(row?.embedding) ? row.embedding : [];
    if (vector.length !== dimensions) return Array.from({ length: dimensions }, () => 0);
    return vector.map((value) => Number(value || 0));
  });
}

function normalizeEmbeddingsPayload(payload) {
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  return rows.map((row) => (Array.isArray(row?.embedding) ? row.embedding : []));
}

function builtinLexicalProvider(runtime) {
  return {
    providerId: 'builtin_lexical',
    effectiveProviderId: 'builtin_lexical',
    configuredProviderId: runtime.provider,
    modelId: runtime.model || BUILTIN_LEXICAL_EMBEDDING_MODEL_ID,
    version: runtime.version || '2',
    dimensions: runtime.dimensions || EMBED_DIM,
    supportsLongContext: false,
    supportsLateChunking: false,
    fallbackUsed: runtime.provider !== 'builtin_lexical',
    fallbackReason: String(runtime.fallbackReason || ''),
    async embedDocuments(texts) {
      return normalizeEmbeddingRows(
        (Array.isArray(texts) ? texts : []).map((text) => lexicalEmbed(text, runtime.dimensions || EMBED_DIM)),
        runtime.dimensions || EMBED_DIM
      );
    },
    async embedQuery(text) {
      return lexicalEmbed(`${QUERY_PREFIX}${String(text || '')}`, runtime.dimensions || EMBED_DIM);
    }
  };
}

function buildEmbeddingUrls(baseUrl, apiPath = '') {
  const normalized = String(baseUrl || '').trim();
  if (!normalized) return [];

  const safePath = String(apiPath || '').trim();
  try {
    const url = new URL(normalized);
    url.hash = '';
    url.search = '';
    const basePath = url.pathname.replace(/\/+$/, '') || '/';
    const origin = url.origin;
    const out = [];
    const seen = new Set();

    function add(pathname) {
      const next = new URL(pathname, origin).toString();
      if (seen.has(next)) return;
      seen.add(next);
      out.push(next);
    }

    if (safePath) {
      add(safePath.startsWith('/') ? safePath : `/${safePath}`);
      return out;
    }

    if (
      basePath === '/v1/embeddings' ||
      basePath === '/api/v1/embeddings' ||
      basePath === '/embeddings'
    ) {
      add(basePath);
      return out;
    }

    if (basePath === '/v1') {
      add('/v1/embeddings');
      add('/api/v1/embeddings');
      return out;
    }

    if (basePath === '/api/v1') {
      add('/api/v1/embeddings');
      add('/v1/embeddings');
      return out;
    }

    if (basePath === '/api') {
      add('/api/v1/embeddings');
      add('/v1/embeddings');
      return out;
    }

    if (basePath === '/') {
      add('/v1/embeddings');
      add('/api/v1/embeddings');
      return out;
    }

    add(`${basePath}/v1/embeddings`);
    add(`${basePath}/api/v1/embeddings`);
    add('/v1/embeddings');
    add('/api/v1/embeddings');
    return out;
  } catch {
    return [];
  }
}

async function fetchOpenAiCompatibleEmbeddings(texts, runtime) {
  const urls = buildEmbeddingUrls(runtime.baseUrl, runtime.apiPath);
  if (urls.length === 0) {
    throw new Error('embedding_base_url_required');
  }

  let fallback = null;
  for (const url of urls) {
    const body = {
      model: runtime.model,
      input: texts,
      encoding_format: 'float'
    };
    if (runtime.dimensions) body.dimensions = runtime.dimensions;

    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(runtime.token ? { Authorization: `Bearer ${runtime.token}` } : {})
      },
      body: JSON.stringify(body)
    });

    if (resp.ok) {
      const payload = await resp.json();
      const embeddings = normalizeEmbeddingsPayload(payload);
      const dimensions = embeddings[0]?.length || runtime.dimensions || EMBED_DIM;
      return {
        vectors: normalizeEmbeddingRows(embeddings, dimensions),
        dimensions,
        modelId: String(payload?.model || runtime.model || 'openai-compatible-embedding').trim() || 'openai-compatible-embedding'
      };
    }

    if (resp.status === 404 || resp.status === 405) {
      fallback = resp;
      continue;
    }
    const detail = await resp.text();
    throw new Error(`embedding_request_failed:${resp.status}:${detail.slice(0, 256)}`);
  }

  if (fallback) {
    throw new Error(`embedding_request_failed:${fallback.status}`);
  }
  throw new Error('embedding_request_failed');
}

async function getEmbeddingProvider(options = {}) {
  const runtime = resolveEmbeddingRuntime(options.ragConfig || {}, options.upstreamConfig || {});

  if (runtime.provider === 'legacy_hash') {
    return {
      providerId: 'legacy_hash',
      modelId: LEGACY_HASH_EMBEDDING_MODEL_ID,
      version: '1',
      dimensions: runtime.dimensions || EMBED_DIM,
      supportsLongContext: false,
      supportsLateChunking: false,
      async embedDocuments(texts) {
        return normalizeEmbeddingRows(
          (Array.isArray(texts) ? texts : []).map((text) => hashedEmbed(text, runtime.dimensions || EMBED_DIM)),
          runtime.dimensions || EMBED_DIM
        );
      },
      async embedQuery(text) {
        return hashedEmbed(`${QUERY_PREFIX}${String(text || '')}`, runtime.dimensions || EMBED_DIM);
      }
    };
  }

  if (runtime.provider === 'openai_compatible') {
    return {
      providerId: 'openai_compatible',
      effectiveProviderId: 'openai_compatible',
      configuredProviderId: 'openai_compatible',
      modelId: runtime.model,
      version: runtime.version,
      dimensions: runtime.dimensions,
      supportsLongContext: true,
      supportsLateChunking: false,
      fallbackUsed: false,
      fallbackReason: '',
      async embedDocuments(texts) {
        try {
          const result = await fetchOpenAiCompatibleEmbeddings(Array.isArray(texts) ? texts : [], runtime);
          return result.vectors;
        } catch (err) {
          if (String(runtime.fallbackPolicy || '') !== 'fallback_to_builtin') throw err;
          const fallback = builtinLexicalProvider({
            ...runtime,
            fallbackReason: err && err.message ? err.message : 'embedding_provider_failed'
          });
          this.modelId = fallback.modelId;
          this.version = fallback.version;
          this.dimensions = fallback.dimensions;
          this.effectiveProviderId = fallback.effectiveProviderId;
          this.fallbackUsed = true;
          this.fallbackReason = fallback.fallbackReason;
          return fallback.embedDocuments(texts);
        }
      },
      async embedQuery(text) {
        try {
          const result = await fetchOpenAiCompatibleEmbeddings([String(text || '')], runtime);
          return result.vectors[0] || [];
        } catch (err) {
          if (String(runtime.fallbackPolicy || '') !== 'fallback_to_builtin') throw err;
          const fallback = builtinLexicalProvider({
            ...runtime,
            fallbackReason: err && err.message ? err.message : 'embedding_provider_failed'
          });
          this.modelId = fallback.modelId;
          this.version = fallback.version;
          this.dimensions = fallback.dimensions;
          this.effectiveProviderId = fallback.effectiveProviderId;
          this.fallbackUsed = true;
          this.fallbackReason = fallback.fallbackReason;
          return fallback.embedQuery(text);
        }
      }
    };
  }

  return builtinLexicalProvider(runtime);
}

async function embedDocuments(texts, options = {}) {
  const provider = await getEmbeddingProvider(options);
  const vectors = await provider.embedDocuments(Array.isArray(texts) ? texts : []);
  return { provider, vectors };
}

async function embedQuery(text, options = {}) {
  const provider = await getEmbeddingProvider(options);
  const vector = await provider.embedQuery(text);
  return { provider, vector };
}

module.exports = {
  EMBED_DIM,
  MAX_TOKENS,
  QUERY_PREFIX,
  tokenize,
  truncateTokens,
  cosineSimilarity,
  hash32,
  l2Normalize,
  hashedEmbed,
  lexicalEmbed,
  buildEmbeddingUrls,
  getEmbeddingProvider,
  embedDocuments,
  embedQuery
};
