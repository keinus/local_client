const crypto = require('node:crypto');
const {
  DEFAULT_EMBED_DIM,
  LEGACY_HASH_EMBEDDING_MODEL_ID,
  BUILTIN_LEXICAL_EMBEDDING_MODEL_ID,
  BUNDLED_NOMIC_EMBEDDING_MODEL_ID,
  BUNDLED_NOMIC_EMBEDDING_VERSION,
  resolveEmbeddingRuntime
} = require('./ragOptions');
const {
  BUNDLED_NOMIC_EMBEDDING_DTYPE,
  withTrailingSep,
  resolveBundledModelsRoot,
  getMissingBundledModelFiles
} = require('./bundledModels');
const { tokenizeForSearch, splitIdentifier, charNgramArray } = require('./textNormalization');

const EMBED_DIM = DEFAULT_EMBED_DIM;
const MAX_TOKENS = 512;
const QUERY_PREFIX = 'Represent this sentence for searching relevant passages: ';
const NOMIC_DOCUMENT_PREFIX = 'search_document: ';
const NOMIC_QUERY_PREFIX = 'search_query: ';
let nomicExtractorPromise = null;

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

function normalizeEmbeddingInputs(texts) {
  if (!Array.isArray(texts)) return [String(texts || '')];
  return texts.map((text) => String(text || ''));
}

function buildEmbeddingRequestVariants(texts, runtime, options = {}) {
  const normalizedTexts = normalizeEmbeddingInputs(texts);
  const scalarInput = Boolean(options.scalarInput);
  const input = scalarInput ? normalizedTexts[0] || '' : normalizedTexts;
  const base = {
    model: runtime.model,
    input
  };
  const variants = [];
  const seen = new Set();

  function add(label, includeEncodingFormat, includeDimensions) {
    const body = { ...base };
    if (includeEncodingFormat) body.encoding_format = 'float';
    if (includeDimensions && runtime.dimensions) body.dimensions = runtime.dimensions;
    const key = JSON.stringify(body);
    if (seen.has(key)) return;
    seen.add(key);
    variants.push({ label, body });
  }

  add(scalarInput ? 'scalar_full' : 'batch_full', true, true);
  add(scalarInput ? 'scalar_no_dimensions' : 'batch_no_dimensions', true, false);
  add(scalarInput ? 'scalar_no_encoding_format' : 'batch_no_encoding_format', false, true);
  add(scalarInput ? 'scalar_plain' : 'batch_plain', false, false);

  return variants;
}

function describeEmbeddingUrl(url) {
  try {
    const parsed = new URL(String(url || ''));
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return String(url || '');
  }
}

function buildEmbeddingFailureError(attempt, options = {}) {
  const detail = String(attempt?.detail || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 256);
  const parts = [];
  if (attempt?.label) parts.push(`attempt=${attempt.label}`);
  if (Number.isInteger(options.failedIndex)) parts.push(`input_index=${options.failedIndex + 1}`);
  if (attempt?.url) parts.push(`url=${describeEmbeddingUrl(attempt.url)}`);
  const suffix = parts.length ? ` [${parts.join(' ')}]` : '';
  if (attempt?.status) {
    return new Error(`embedding_request_failed:${attempt.status}${detail ? `:${detail}` : ''}${suffix}`);
  }
  return new Error(`embedding_request_failed${detail ? `:${detail}` : ''}${suffix}`);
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

function normalizeNomicDimensions(value, fallback = EMBED_DIM) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(32, Math.min(EMBED_DIM, Math.floor(n)));
}

async function getBundledNomicRuntime() {
  if (nomicExtractorPromise) return nomicExtractorPromise;

  nomicExtractorPromise = (async () => {
    const missing = getMissingBundledModelFiles(BUNDLED_NOMIC_EMBEDDING_MODEL_ID);
    if (missing.length > 0) {
      throw new Error(`bundled_model_missing:${missing.join(',')}`);
    }

    const mod = await import('@huggingface/transformers');
    const { pipeline, env, layer_norm } = mod;
    env.localModelPath = withTrailingSep(resolveBundledModelsRoot());
    env.allowLocalModels = true;
    env.allowRemoteModels = false;
    env.useFSCache = false;
    env.useBrowserCache = false;

    const extractor = await pipeline('feature-extraction', BUNDLED_NOMIC_EMBEDDING_MODEL_ID, {
      local_files_only: true,
      device: 'cpu',
      dtype: BUNDLED_NOMIC_EMBEDDING_DTYPE
    });
    return { extractor, layer_norm };
  })().catch((err) => {
    nomicExtractorPromise = null;
    throw err;
  });

  return nomicExtractorPromise;
}

function prefixNomicTexts(texts, prefix) {
  return (Array.isArray(texts) ? texts : []).map((text) => `${prefix}${String(text || '')}`);
}

async function embedWithBundledNomic(texts, runtime, prefix) {
  const { extractor, layer_norm } = await getBundledNomicRuntime();
  const output = await extractor(prefixNomicTexts(texts, prefix), {
    pooling: 'mean',
    normalize: false
  });
  const normalized = layer_norm(output, [output.dims[1]]);
  const targetDim = normalizeNomicDimensions(runtime.dimensions, normalized.dims[1] || EMBED_DIM);
  const sliced = targetDim < normalized.dims[1] ? normalized.slice(null, [0, targetDim]) : normalized;
  return normalizeEmbeddingRows(sliced.normalize(2, -1).tolist(), targetDim);
}

function bundledNomicProvider(runtime) {
  return {
    providerId: 'builtin_nomic',
    effectiveProviderId: 'builtin_nomic',
    configuredProviderId: runtime.provider,
    modelId: BUNDLED_NOMIC_EMBEDDING_MODEL_ID,
    version: BUNDLED_NOMIC_EMBEDDING_VERSION,
    dimensions: normalizeNomicDimensions(runtime.dimensions, EMBED_DIM),
    supportsLongContext: true,
    supportsLateChunking: false,
    fallbackUsed: runtime.provider !== 'builtin_nomic',
    fallbackReason: String(runtime.fallbackReason || ''),
    async embedDocuments(texts) {
      return embedWithBundledNomic(Array.isArray(texts) ? texts : [], runtime, NOMIC_DOCUMENT_PREFIX);
    },
    async embedQuery(text) {
      const vectors = await embedWithBundledNomic([String(text || '')], runtime, NOMIC_QUERY_PREFIX);
      return vectors[0] || [];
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

  const normalizedTexts = normalizeEmbeddingInputs(texts);
  let fallback = null;
  let lastFailure = null;

  async function requestEmbeddingVariant(url, variant) {
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(runtime.token ? { Authorization: `Bearer ${runtime.token}` } : {})
      },
      body: JSON.stringify(variant.body)
    });

    if (resp.ok) {
      const payload = await resp.json();
      const embeddings = normalizeEmbeddingsPayload(payload);
      const dimensions = embeddings[0]?.length || runtime.dimensions || EMBED_DIM;
      return {
        ok: true,
        vectors: normalizeEmbeddingRows(embeddings, dimensions),
        dimensions,
        modelId: String(payload?.model || runtime.model || 'openai-compatible-embedding').trim() || 'openai-compatible-embedding'
      };
    }

    const detail = await resp.text();
    return {
      ok: false,
      attempt: {
        status: resp.status,
        detail,
        label: variant.label,
        url
      }
    };
  }

  async function requestWithVariants(url, requestTexts, options = {}) {
    const variants = buildEmbeddingRequestVariants(requestTexts, runtime, options);
    let lastAttempt = null;

    for (const variant of variants) {
      const result = await requestEmbeddingVariant(url, variant);
      if (result.ok) return { ok: true, result };
      lastAttempt = result.attempt;
      if (lastAttempt.status === 404 || lastAttempt.status === 405) {
        return { ok: false, kind: 'path_miss', attempt: lastAttempt };
      }
    }

    return { ok: false, kind: 'failure', attempt: lastAttempt };
  }

  async function requestPerInput(url, requestTexts) {
    const vectors = [];
    let dimensions = runtime.dimensions || EMBED_DIM;
    let modelId = String(runtime.model || 'openai-compatible-embedding').trim() || 'openai-compatible-embedding';

    for (let index = 0; index < requestTexts.length; index += 1) {
      const single = await requestWithVariants(url, [requestTexts[index]], { scalarInput: true });
      if (!single.ok) {
        return {
          ok: false,
          kind: single.kind,
          attempt: single.attempt,
          failedIndex: index
        };
      }
      const vector = Array.isArray(single.result.vectors[0]) ? single.result.vectors[0] : [];
      vectors.push(vector);
      if (vector.length > 0) dimensions = vector.length;
      if (single.result.modelId) modelId = single.result.modelId;
    }

    return {
      ok: true,
      result: {
        vectors: normalizeEmbeddingRows(vectors, dimensions),
        dimensions,
        modelId
      }
    };
  }

  for (const url of urls) {
    const batch = await requestWithVariants(url, normalizedTexts, { scalarInput: false });
    if (batch.ok) {
      return batch.result;
    }

    if (batch.kind === 'path_miss') {
      fallback = batch.attempt;
      continue;
    }
    lastFailure = batch.attempt;

    if (normalizedTexts.length === 1) {
      const scalar = await requestWithVariants(url, normalizedTexts, { scalarInput: true });
      if (scalar.ok) {
        return scalar.result;
      }
      if (scalar.kind === 'path_miss') {
        fallback = scalar.attempt;
        continue;
      }
      lastFailure = scalar.attempt;
      continue;
    }

    const perInput = await requestPerInput(url, normalizedTexts);
    if (perInput.ok) {
      return perInput.result;
    }
    if (perInput.kind === 'path_miss') {
      fallback = perInput.attempt;
      continue;
    }
    lastFailure = {
      ...perInput.attempt,
      failedIndex: perInput.failedIndex
    };
  }

  if (lastFailure) {
    throw buildEmbeddingFailureError(lastFailure, { failedIndex: lastFailure.failedIndex });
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

  if (runtime.provider === 'builtin_nomic') {
    const provider = bundledNomicProvider(runtime);
    if (String(runtime.fallbackPolicy || '') !== 'fallback_to_builtin') {
      return provider;
    }
    return {
      ...provider,
      async embedDocuments(texts) {
        try {
          return await provider.embedDocuments(texts);
        } catch (err) {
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
          return await provider.embedQuery(text);
        } catch (err) {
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
