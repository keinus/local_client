const {
  DEFAULT_CONTEXT_WINDOW_TOKENS,
  compactOpenAiModelProfile,
  resolveOpenAiModelProfile
} = require('./openAiModelProfile');

function parseJsonSafe(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function normalizeBaseUrl(baseUrl) {
  const raw = String(baseUrl || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    url.hash = '';
    url.search = '';
    url.pathname = url.pathname.replace(/\/+$/, '') || '/';
    return url.toString().replace(/\/$/, url.pathname === '/' ? '' : '/');
  } catch {
    return '';
  }
}

function buildModelCatalogUrls(baseUrl) {
  const normalized = normalizeBaseUrl(baseUrl);
  if (!normalized) return [];

  const url = new URL(normalized);
  const origin = url.origin;
  const basePath = url.pathname.replace(/\/+$/, '') || '/';
  const out = [];
  const seen = new Set();

  function add(pathname) {
    const next = new URL(pathname, origin).toString();
    if (seen.has(next)) return;
    seen.add(next);
    out.push(next);
  }

  if (basePath === '/api/v1/models' || basePath === '/v1/models') {
    add(basePath);
    return out;
  }

  if (basePath === '/api/v1') {
    add('/api/v1/models');
    add('/v1/models');
    return out;
  }

  if (basePath === '/api') {
    add('/api/v1/models');
    add('/v1/models');
    return out;
  }

  if (basePath === '/v1') {
    add('/v1/models');
    add('/api/v1/models');
    return out;
  }

  if (basePath === '/') {
    add('/api/v1/models');
    add('/v1/models');
    return out;
  }

  add(`${basePath}/api/v1/models`);
  add(`${basePath}/v1/models`);
  add('/api/v1/models');
  add('/v1/models');
  return out;
}

function buildChatCompletionUrls(baseUrl) {
  const normalized = normalizeBaseUrl(baseUrl);
  if (!normalized) return [];

  const url = new URL(normalized);
  const origin = url.origin;
  const basePath = url.pathname.replace(/\/+$/, '') || '/';
  const out = [];
  const seen = new Set();

  function add(pathname) {
    const next = new URL(pathname, origin).toString();
    if (seen.has(next)) return;
    seen.add(next);
    out.push(next);
  }

  if (
    basePath === '/api/chat/completions' ||
    basePath === '/v1/chat/completions' ||
    basePath === '/api/v1/chat/completions'
  ) {
    add(basePath);
    return out;
  }

  if (basePath === '/api/v1') {
    add('/api/chat/completions');
    add('/api/v1/chat/completions');
    add('/v1/chat/completions');
    return out;
  }

  if (basePath === '/api') {
    add('/api/chat/completions');
    add('/api/v1/chat/completions');
    add('/v1/chat/completions');
    return out;
  }

  if (basePath === '/v1') {
    add('/v1/chat/completions');
    add('/api/chat/completions');
    add('/api/v1/chat/completions');
    return out;
  }

  if (basePath === '/') {
    add('/api/chat/completions');
    add('/v1/chat/completions');
    add('/api/v1/chat/completions');
    return out;
  }

  add(`${basePath}/api/chat/completions`);
  add(`${basePath}/v1/chat/completions`);
  add(`${basePath}/api/v1/chat/completions`);
  add('/api/chat/completions');
  add('/v1/chat/completions');
  add('/api/v1/chat/completions');
  return out;
}

function asTrimmedString(value) {
  if (value == null) return '';
  if (Array.isArray(value)) {
    return value.map((item) => String(item || '').trim()).filter(Boolean).join(', ');
  }
  return String(value).trim();
}

function pickString(sources, keys) {
  for (const source of sources) {
    if (!source || typeof source !== 'object') continue;
    for (const key of keys) {
      const value = asTrimmedString(source[key]);
      if (value) return value;
    }
  }
  return '';
}

function pickNumber(sources, keys) {
  for (const source of sources) {
    if (!source || typeof source !== 'object') continue;
    for (const key of keys) {
      const raw = source[key];
      if (raw == null || raw === '') continue;
      const value = Number(raw);
      if (Number.isFinite(value) && value > 0) return Math.floor(value);
      const digits = String(raw).match(/\d+/);
      if (digits) {
        const parsed = Number(digits[0]);
        if (Number.isFinite(parsed) && parsed > 0) return Math.floor(parsed);
      }
    }
  }
  return null;
}

function pickStringArray(sources, keys) {
  for (const source of sources) {
    if (!source || typeof source !== 'object') continue;
    for (const key of keys) {
      if (!Array.isArray(source[key])) continue;
      const values = source[key].map((item) => asTrimmedString(item)).filter(Boolean);
      if (values.length) return values;
    }
  }
  return [];
}

function pickRawArray(sources, keys) {
  for (const source of sources) {
    if (!source || typeof source !== 'object') continue;
    for (const key of keys) {
      if (Array.isArray(source[key])) return source[key];
    }
  }
  return [];
}

function extractModelMetadata(row) {
  const sources = [row, row?.info, row?.info?.meta, row?.meta, row?.details, row?.metadata, row?.model_info];
  const architectureSources = [row?.architecture, row?.info?.architecture, row?.metadata?.architecture];
  const providerSources = [row?.top_provider, row?.topProvider, row?.provider, row?.info?.top_provider];
  const id = pickString(sources, ['id', 'model', 'name']);
  const label = pickString(sources, ['name', 'label', 'id', 'model']) || id;
  const description = pickString(sources, ['description', 'summary', 'info']);
  const ownedBy = pickString(sources, ['owned_by', 'provider', 'backend', 'vendor']);
  const parameterSize = pickString(sources, ['parameter_size', 'size', 'model_size', 'params', 'parameterSize']);
  const quantization = pickString(sources, ['quantization_level', 'quantization', 'quantizationLevel']);
  const family =
    pickString(sources, ['family', 'architecture', 'model_family', 'arch']) ||
    pickString([row?.details], ['family']);
  const families = pickStringArray(sources, ['families']);
  const format = pickString(sources, ['format']);
  const tokenizer = pickString(sources, ['tokenizer']);
  const contextWindow = pickNumber(sources, [
    'context_length',
    'context_window',
    'max_context_length',
    'max_input_tokens',
    'num_ctx',
    'num_context'
  ]) || DEFAULT_CONTEXT_WINDOW_TOKENS;
  const maxOutputTokens = pickNumber(sources, [
    'max_output_tokens',
    'max_tokens',
    'max_completion_tokens',
    'num_predict'
  ]) || pickNumber(providerSources, [
    'max_completion_tokens',
    'max_output_tokens'
  ]);
  const supportedParameters = pickStringArray(sources, ['supported_parameters', 'supportedParameters', 'parameters']);
  const inputModalities = pickRawArray(architectureSources, ['input_modalities', 'inputModalities'])
    .map((item) => String(item || '').trim())
    .filter(Boolean);
  const outputModalities = pickRawArray(architectureSources, ['output_modalities', 'outputModalities'])
    .map((item) => String(item || '').trim())
    .filter(Boolean);
  const raw = row && typeof row === 'object' ? row : {};
  const profile = resolveOpenAiModelProfile(id, {
    id,
    family,
    ownedBy,
    contextWindow,
    maxOutputTokens,
    supportedParameters,
    inputModalities,
    outputModalities,
    raw
  });
  const profileSummary = compactOpenAiModelProfile(profile);

  return {
    id,
    label,
    description,
    ownedBy,
    parameterSize,
    quantization,
    family,
    families,
    format,
    tokenizer,
    contextWindow,
    maxOutputTokens,
    supportedParameters,
    inputModalities,
    outputModalities,
    toolCallStrategy: profileSummary.toolCallStrategy,
    supportsNativeToolCalls: profileSummary.supportsNativeToolCalls,
    supportsJsonMode: profileSummary.supportsJsonMode,
    supportsTemperature: profileSummary.supportsTemperature,
    reasoningMode: profileSummary.reasoningMode,
    recommendedForAgentic: profileSummary.recommendedForAgentic,
    profileWarnings: profileSummary.warnings,
    profile: profileSummary,
    raw
  };
}

function normalizeModelRows(payload) {
  const rows = Array.isArray(payload?.data)
    ? payload.data
    : Array.isArray(payload?.models)
      ? payload.models
      : Array.isArray(payload)
        ? payload
        : [];

  const seen = new Set();
  const out = [];
  for (const row of rows) {
    const model = extractModelMetadata(row);
    if (!model.id || seen.has(model.id)) continue;
    seen.add(model.id);
    out.push(model);
  }
  return out;
}

function fallbackModelCatalog(defaultModelId) {
  const safeId = String(defaultModelId || 'local-mvp-model').trim() || 'local-mvp-model';
  return [
    {
      id: safeId,
      label: safeId,
      description: '',
      ownedBy: 'localrag',
      parameterSize: '',
      quantization: '',
      family: '',
      families: [],
      format: '',
      tokenizer: '',
      contextWindow: DEFAULT_CONTEXT_WINDOW_TOKENS,
      maxOutputTokens: null,
      supportedParameters: [],
      inputModalities: ['text'],
      outputModalities: ['text'],
      ...compactOpenAiModelProfile(resolveOpenAiModelProfile(safeId))
    }
  ];
}

function modelCatalogPayload(models, defaultModelId) {
  const rows = Array.isArray(models) && models.length ? models : fallbackModelCatalog(defaultModelId);
  return {
    object: 'list',
    data: rows.map((row) => ({
      id: row.id,
      object: 'model',
      name: row.label || row.id,
      owned_by: row.ownedBy || 'localrag',
      description: row.description || undefined,
      context_length: row.contextWindow || undefined,
      max_output_tokens: row.maxOutputTokens || undefined,
      parameter_size: row.parameterSize || undefined,
      quantization: row.quantization || undefined,
      family: row.family || undefined,
      families: Array.isArray(row.families) && row.families.length ? row.families : undefined,
      format: row.format || undefined,
      tokenizer: row.tokenizer || undefined,
      supported_parameters: Array.isArray(row.supportedParameters) && row.supportedParameters.length ? row.supportedParameters : undefined,
      architecture: row.inputModalities || row.outputModalities
        ? {
            input_modalities: Array.isArray(row.inputModalities) && row.inputModalities.length ? row.inputModalities : ['text'],
            output_modalities: Array.isArray(row.outputModalities) && row.outputModalities.length ? row.outputModalities : ['text']
          }
        : undefined,
      localrag_profile: row.profile || {
        toolCallStrategy: row.toolCallStrategy || undefined,
        supportsNativeToolCalls: row.supportsNativeToolCalls,
        supportsJsonMode: row.supportsJsonMode,
        supportsTemperature: row.supportsTemperature,
        reasoningMode: row.reasoningMode || undefined,
        recommendedForAgentic: row.recommendedForAgentic,
        warnings: row.profileWarnings
      }
    }))
  };
}

async function fetchModelCatalog({ baseUrl, token, timeoutMs = 60000, fetchImpl = fetch }) {
  const urls = buildModelCatalogUrls(baseUrl);
  if (!urls.length) {
    return { models: [], sourceUrl: '' };
  }

  let lastError = null;
  let emptyResult = null;
  for (const url of urls) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetchImpl(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        signal: controller.signal
      });
      const text = await resp.text();
      const payload = parseJsonSafe(text);
      if (!resp.ok) {
        const message = payload?.error?.message || text || `HTTP ${resp.status}`;
        if (resp.status === 404 || resp.status === 405) {
          lastError = new Error(message);
          continue;
        }
        throw new Error(message);
      }

      const models = normalizeModelRows(payload);
      if (models.length) {
        return { models, sourceUrl: url, payload };
      }
      if (!emptyResult) {
        emptyResult = { models: [], sourceUrl: url, payload, empty: true };
      }
      lastError = new Error('model_catalog_empty');
    } catch (err) {
      if (err?.name === 'AbortError') {
        if (emptyResult) {
          lastError = new Error('upstream_timeout');
          continue;
        }
        throw new Error('upstream_timeout');
      }
      lastError = err instanceof Error ? err : new Error(String(err || 'model_catalog_fetch_failed'));
    } finally {
      clearTimeout(timer);
    }
  }

  if (emptyResult) return emptyResult;
  throw lastError || new Error('model_catalog_fetch_failed');
}

module.exports = {
  buildChatCompletionUrls,
  buildModelCatalogUrls,
  fallbackModelCatalog,
  fetchModelCatalog,
  modelCatalogPayload,
  normalizeModelRows,
  normalizeBaseUrl,
  parseJsonSafe
};
